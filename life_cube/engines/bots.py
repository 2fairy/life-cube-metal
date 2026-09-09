"""Движок «боты» — мир без видов в коде: геном как список условий.

Замысел (docs/engines/bots.md, ТЗ — life-cube-bots-tz): в коде нет ни мха,
ни хищника. Есть одна клетка-организм, поведение которой целиком задано её
геномом — упорядоченным списком из 32 правил «условие → действие». Первое
совпавшее правило выигрывает. Условие — маска над 14-битным словом сенсоров
плюс внутреннее состояние (3 бита); действие — одно из 14 плюс новое
состояние. Это конечный автомат, а не таблица рефлексов: без состояния —
рефлекс, с состоянием — жизненный цикл.

Мир даёт две валюты:

  * ЭНЕРГИЯ — поток. Приходит от солнца, уходит в тепло (обмен, действия,
    половина при поедании). Позволяет действовать. Не сохраняется.
  * ВЕЩЕСТВО — строго замкнуто. minerals(столбцы) + тела + карманы + детрит
    = const, до единицы, каждое поколение. Позволяет размножаться: без
    вещества в кармане делиться нельзя, сколько бы энергии ни было.

Солнце не мигает, а ходит: высота по фазе суток из таблицы, азимут — восемь
направлений за оборот; проход света идёт вдоль наклонного луча (сдвиг на один
столбец каждые k слоёв). Ночь — просто ноль света; порога «день/ночь» в мире
нет. Сезон — предел высоты солнца в полдень и скорость разложения.

Наследует «железные» ограничения `iron`: только целые, только соседи +
столбец, случайность из хеша координат, движение «тягой». Тот же сид — тот
же мир бит-в-бит.
"""

import colorsys
from dataclasses import dataclass, field

import numpy as np

from . import Rules, seeding_json
from ..terrain import TERRAIN_LABEL, TERRAIN_RANGE, make_relief
from .iron import DIRS, U32, downhill, hash32, relief, shift2, thr

# ------------------------------------------------------------------ константы
MAX_STRAINS = 64            # слотов геномов (= «видов» для панели); species — uint8
N_RULES = 32
N_FIELDS = 5                # care, value, st_in, action, st_out
SENSOR_BITS = 14
N_SENSOR = 1 << SENSOR_BITS
N_STATES = 8
ANY_STATE = 7               # st_in: любое состояние
KEEP_STATE = 7              # st_out: не менять

F_CARE, F_VALUE, F_STIN, F_ACT, F_STOUT = range(N_FIELDS)

# --- сенсорное слово ---------------------------------------------------------
SB_LIGHT, SB_DARK, SB_ENERGY, SB_CARRY, SB_MINERAL, SB_AHEAD, SB_KIN, SB_WET = 0, 3, 4, 6, 7, 9, 12, 13
SENSORS = (("light", SB_LIGHT, 3), ("dark", SB_DARK, 1), ("energy", SB_ENERGY, 2),
           ("carry", SB_CARRY, 1), ("mineral", SB_MINERAL, 2), ("ahead", SB_AHEAD, 3),
           ("kin", SB_KIN, 1), ("wet", SB_WET, 1))
SENSOR_LABELS = {"light": "свет здесь 0..7", "dark": "темнеет", "energy": "своя энергия 0..3",
                 "carry": "вещество в кармане", "mineral": "минералы в столбце 0..3",
                 "ahead": "впереди: 0 пусто 1 твердь 2 детрит 3 родич 4 чужой",
                 "kin": "родичей вокруг > 2", "wet": "столбец мокрый"}
AHEAD_EMPTY, AHEAD_SOLID, AHEAD_DETRITUS, AHEAD_KIN, AHEAD_FOREIGN = 0, 1, 2, 3, 4

# --- действия ----------------------------------------------------------------
(A_WAIT, A_PHOTO, A_PUMP, A_MOVE, A_TURN_L, A_TURN_R, A_DIV_FWD, A_DIV_UP, A_EAT,
 A_SCAVENGE, A_GIVE_E, A_GIVE_M, A_DORMANT, A_LYSIS) = range(14)
A_NOP = 15                  # правило выключено (пустой слот / удалено мутацией)
ACTION_NAMES = ("ждать", "фотосинтез", "качать", "шаг", "поворот+", "поворот−",
                "делиться вперёд", "делиться вверх", "съесть", "есть детрит",
                "отдать энергию", "отдать вещество", "анабиоз", "лизис", "—", "выкл")

# --- направления 0..5: +x −x +y −y +z −z ---------------------------------------
DIR6 = ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1))
OPP = (1, 0, 3, 2, 5, 4)
N_DIR = 6

# --- солнце ------------------------------------------------------------------
# высота солнца по фазе суток (32 шага): 18/32 света, плавные рассвет и закат
ELEV = (0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 7,
        7, 7, 7, 7, 6, 5, 4, 3, 2, 1, 0, 0, 0, 0, 0, 0)
# азимут — восемь направлений за оборот
AZIMUTH = ((1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1))
# слоёв на один столбец сдвига луча по высоте солнца; 0 — вертикально
KSHIFT = (1, 1, 2, 2, 3, 3, 4, 0)
# сезон: предел высоты солнца в полдень по фазе года (16 шагов)
SEASON = (3, 3, 4, 4, 5, 6, 7, 7, 7, 7, 7, 6, 5, 4, 4, 3)
ABSORB_SOLID = 8            # камень непрозрачен

# соли хеша
S_RAIN, S_DRY, S_TIE, S_MOVE, S_DIV, S_EAT, S_GIVE, S_MUT, S_DECAY, S_DIR = range(1, 11)


# ------------------------------------------------------------------ правила
def rule(action, st_in=ANY_STATE, st_out=KEEP_STATE, **cond):
    """Собрать правило: cond — имя сенсора → значение или (значение, маска)."""
    care = value = 0
    for name, v in cond.items():
        for sname, off, bits in SENSORS:
            if sname == name:
                break
        else:
            raise KeyError(name)
        full = (1 << bits) - 1
        if isinstance(v, tuple):
            val, msk = v
        else:
            val, msk = v, full
        care |= (msk & full) << off
        value |= (val & msk & full) << off
    return (care, value, st_in, action, st_out)


EMPTY_RULE = (0, 0, ANY_STATE, A_NOP, KEEP_STATE)


def genome_from_rules(rules):
    g = np.zeros((N_RULES, N_FIELDS), np.int32)
    g[:] = EMPTY_RULE
    for i, r in enumerate(rules[:N_RULES]):
        g[i] = r
    return g


def rule_text(r):
    care, value, si, a, so = (int(v) for v in r)
    if a == A_NOP:
        return "—"
    parts = []
    for name, off, bits in SENSORS:
        full = (1 << bits) - 1
        m = (care >> off) & full
        if m:
            v = (value >> off) & full
            parts.append(f"{name}={v}" if m == full else f"{name}&{m}={v}")
    if si != ANY_STATE:
        parts.append(f"st={si}")
    out = " ".join(parts) if parts else "*"
    out += f" → {ACTION_NAMES[a]}"
    if so != KEEP_STATE:
        out += f", st:={so}"
    return out


# Основатели: не «виды», а стартовые программы. Что из них вырастет — дело
# отбора. Условия сенсоров: mineral — 2 бита (0 нет / 1 мало / 2 средне /
# 3 много); «не ноль» = два правила по одному биту.
FOUNDERS = {
    "росток": [
        rule(A_DORMANT, light=0),
        rule(A_DIV_FWD, energy=3, carry=1, ahead=AHEAD_EMPTY),
        rule(A_DIV_UP, energy=3, carry=1, kin=1),
        rule(A_TURN_L, energy=3, carry=1),
        rule(A_PUMP, carry=0, mineral=(2, 2)),
        rule(A_PUMP, carry=0, mineral=(1, 1)),
        rule(A_PHOTO),
    ],
    "бродяга": [
        rule(A_EAT, ahead=AHEAD_FOREIGN),
        rule(A_DORMANT, light=0),
        rule(A_DIV_FWD, energy=3, carry=1, ahead=AHEAD_EMPTY),
        rule(A_PUMP, carry=0, mineral=(2, 2)),
        rule(A_PUMP, carry=0, mineral=(1, 1)),
        rule(A_PHOTO, light=(4, 4), energy=(0, 2)),      # E < 48
        rule(A_PHOTO, light=(4, 4), energy=2),           # 48 ≤ E < 96
        rule(A_MOVE, ahead=AHEAD_EMPTY),
        rule(A_TURN_R),
    ],
    "падальщик": [
        rule(A_SCAVENGE, st_in=1, st_out=0),
        rule(A_MOVE, st_out=1, ahead=AHEAD_DETRITUS),
        rule(A_DORMANT, light=0),
        rule(A_DIV_FWD, energy=3, carry=1, ahead=AHEAD_EMPTY),
        rule(A_PUMP, carry=0, mineral=(2, 2)),
        rule(A_PUMP, carry=0, mineral=(1, 1)),
        rule(A_PHOTO, light=(4, 4), energy=(0, 2)),
        rule(A_PHOTO, light=(4, 4), energy=2),
        rule(A_MOVE, ahead=AHEAD_EMPTY),
        rule(A_TURN_L),
    ],
}


def founder_table():
    g = np.zeros((MAX_STRAINS, N_RULES, N_FIELDS), np.int32)
    g[:] = EMPTY_RULE
    for i, rules in enumerate(FOUNDERS.values()):
        g[i] = genome_from_rules(rules)
    return g


def build_lut(genome):
    """Геном (32×5) → таблицы действие/состояние [8 состояний × 2^14 сенсоров].

    Это то, что в железе — ROM или 32 компаратора с приоритетным шифратором;
    здесь считается один раз на штамм, а на шаге остаётся один gather."""
    S = np.arange(N_SENSOR, dtype=np.int32)[None, :]
    ST = np.arange(N_STATES, dtype=np.int32)[:, None]
    act = np.full((N_STATES, N_SENSOR), A_WAIT, np.uint8)
    nst = np.broadcast_to(ST, (N_STATES, N_SENSOR)).astype(np.uint8)
    decided = np.zeros((N_STATES, N_SENSOR), bool)
    for care, value, si, a, so in genome:
        if a == A_NOP:
            continue
        m = ~decided & (((S ^ int(value)) & int(care)) == 0)
        if si != ANY_STATE:
            m = m & (ST == int(si))
        act[m] = int(a)
        if so != KEEP_STATE:
            nst[m] = int(so)
        decided |= m
    return act, nst


def hamming(a, b):
    return int((np.asarray(a) != np.asarray(b)).sum())


def _hsl(i):
    h = (i * 0.618033988) % 1.0
    r, g, b = colorsys.hls_to_rgb(h, 0.55, 0.75)
    return "#%02x%02x%02x" % (int(r * 255), int(g * 255), int(b * 255))


# ------------------------------------------------------------------ конфиг
@dataclass
class BotsConfig:
    n: int = 32
    gens: int = 400
    seed_world: int = 20260904
    seed_mut: int = 20260904

    # рельеф (как в iron)
    floor: int = 2
    stone_fraction: float = 0.35
    hill_radius: float = 0.8
    hill_roughness: float = 0.3
    terrain: int = 0                # 0 гора / 1 плоско / 2 шум / 3 холмы / 4 хребет (см. terrain.py)
    soil_start: float = 0.0

    # климат
    day_len: int = 120              # тиков на оборот солнца
    year_len: int = 0               # тиков на год (0 — сезонов нет)
    sun_max: int = 7                # высота солнца в полдень 0..7
    rain_rate: float = 0.02
    rain_amount: int = 6
    dry_rate: float = 0.15

    # вещество
    mineral_per_col: int = 6        # свободного вещества на столбец на старте (низины богаче)
    lowland_bonus: float = 1.0      # низины богаче (0 — ровно)
    decay_rate: float = 0.004       # абиотическое разложение за тик на единицу детрита
    pump_reach: int = 1             # с какой высоты над поверхностью можно качать

    # энергия
    e_start: int = 40
    e_div: int = 64                 # порог деления
    e_div_cost: int = 32            # плата родителя
    e_child: int = 24               # энергия потомка
    e_move: int = 2
    e_pump: int = 1
    e_give: int = 16
    e_detritus: int = 6
    absorb: int = 1                 # сколько света гасит живая клетка
    max_age: int = 255
    dormant_age: int = 1            # лишний возраст за тик анабиоза

    # эволюция
    mutate: float = 0.02            # шанс мутации при рождении
    max_new_species: int = 2        # новых штаммов за поколение (не больше)
    kin_thr: int = 6                # расстояние Хэмминга (полей), до которого — родич

    seed_density: float = 0.06      # доля столбцов с основателем на старте
    reseed: bool = False
    reseed_on_extinction: bool = True
    reseed_every: int = 200
    reseed_count: int = 40

    genomes: np.ndarray = field(default_factory=founder_table)

    @property
    def n_species(self):
        return MAX_STRAINS


# ------------------------------------------------------------------ утилиты
def shift3(xp, a, d, fill=0):
    """out[c] = a[c + DIR6[d]] (за краем — fill)."""
    out = xp.full_like(a, fill)
    src, dst = [], []
    for axis, s in enumerate(DIR6[d]):
        N = a.shape[axis]
        if s > 0:
            dst.append(slice(0, N - s)); src.append(slice(s, N))
        elif s < 0:
            dst.append(slice(-s, N)); src.append(slice(0, N + s))
        else:
            dst.append(slice(0, N)); src.append(slice(0, N))
    out[tuple(dst)] = a[tuple(src)]
    return out


def select_dir(xp, arrs, d):
    """Из шести массивов взять для каждой клетки тот, что по её направлению d."""
    out = arrs[0]
    for k in range(1, N_DIR):
        out = xp.where(d == k, arrs[k], out)
    return out


def pull(xp, target_ok, offers, order):
    """Тяга. target_ok — кто может принять; offers[d] — кто предлагает себя в
    направлении d (в соседа c + DIR6[d]); order — сдвиг приоритета (n³ uint32).
    -> src_dir (n³ int32; −1 — никто), chosen (bool у ИСТОЧНИКОВ)."""
    src_dir = xp.full(target_ok.shape, -1, np.int32)
    taken = xp.zeros(target_ok.shape, bool)
    for k in range(N_DIR):
        dk = ((order + U32(k)) % U32(N_DIR)).astype(np.int32)
        for d in range(N_DIR):
            # источник стоит в направлении d от цели и предлагает себя в OPP[d]
            off = shift3(xp, offers[OPP[d]], d)
            p = target_ok & ~taken & (dk == d) & off
            src_dir = xp.where(p, d, src_dir)
            taken = taken | p
    chosen = xp.zeros(target_ok.shape, bool)
    for d in range(N_DIR):
        chosen = chosen | shift3(xp, src_dir == d, OPP[d])
    return src_dir, chosen


def from_src(xp, a, src_dir, fill=0):
    """Значение поля источника, принесённое в цель по src_dir."""
    out = xp.full_like(a, fill)
    for d in range(N_DIR):
        out = xp.where(src_dir == d, shift3(xp, a, d), out)
    return out


# ------------------------------------------------------------------ движок
class BotsRules(Rules):
    name = "bots"
    title = "Боты: геном из условий, замкнутое вещество"
    summary = ("Видов в коде нет: одна клетка-организм, поведение — список правил "
               "«условие → действие» с внутренним состоянием. Энергия — поток от "
               "солнца, вещество — замкнуто до единицы (почва → тело → детрит → "
               "почва). Солнце ходит по кругу, тени косые. Мутации рождают штаммы, "
               "родство — по расстоянию Хэмминга.")
    doc = "docs/engines/bots.md"
    Config = BotsConfig
    heightmaps = True
    terrain_changes = False
    dynamic_species = True
    can_fork = True
    can_seed = True

    WORLD_PARAMS = ("n", "seed_world", "seed_mut", "terrain", "stone_fraction", "hill_radius", "hill_roughness",
                    "day_len", "year_len", "sun_max", "rain_rate", "rain_amount", "dry_rate",
                    "mineral_per_col", "lowland_bonus", "decay_rate", "pump_reach",
                    "e_div", "e_div_cost", "e_child", "e_move", "e_give", "e_detritus", "absorb",
                    "max_age", "mutate", "max_new_species", "kin_thr", "seed_density")
    WORLD_RANGES = {"n": [16, 128, 16], "terrain": TERRAIN_RANGE, "stone_fraction": [0.1, 0.7, 0.05], "hill_radius": [0.3, 1.2, 0.05],
                    "hill_roughness": [0.0, 0.8, 0.05], "day_len": [16, 1000, 8], "year_len": [0, 20000, 100],
                    "sun_max": [1, 7, 1], "rain_rate": [0.0, 0.2, 0.005], "rain_amount": [0, 15, 1],
                    "dry_rate": [0.0, 1.0, 0.05], "mineral_per_col": [0, 200, 1], "lowland_bonus": [0.0, 4.0, 0.25],
                    "decay_rate": [0.0, 0.05, 0.0005], "pump_reach": [0, 8, 1],
                    "e_div": [8, 250, 1], "e_div_cost": [4, 200, 1], "e_child": [1, 200, 1],
                    "e_move": [0, 16, 1], "e_give": [1, 64, 1], "e_detritus": [0, 32, 1], "absorb": [0, 7, 1],
                    "max_age": [10, 255, 1], "mutate": [0.0, 0.5, 0.005], "max_new_species": [0, 16, 1],
                    "kin_thr": [0, 40, 1], "seed_density": [0.0, 0.5, 0.01]}
    WORLD_LABELS = {"n": "размер куба", "seed_world": "сид мира", "seed_mut": "сид жизни", "terrain": TERRAIN_LABEL,
                    "stone_fraction": "высота горы", "hill_radius": "радиус горы", "hill_roughness": "складки",
                    "day_len": "сутки (тиков)", "year_len": "год (тиков, 0 — без сезонов)",
                    "sun_max": "солнце в полдень", "rain_rate": "дождь: шанс в столбце",
                    "rain_amount": "дождь: влага", "dry_rate": "высыхание",
                    "mineral_per_col": "вещества на столбец", "lowland_bonus": "низины богаче",
                    "decay_rate": "разложение детрита", "pump_reach": "качать с высоты до",
                    "e_div": "порог деления", "e_div_cost": "плата за деление", "e_child": "энергия потомка",
                    "e_move": "цена шага", "e_give": "передача энергии", "e_detritus": "энергия из детрита",
                    "absorb": "тень от клетки", "max_age": "предел возраста",
                    "mutate": "шанс мутации", "max_new_species": "новых штаммов за поколение",
                    "kin_thr": "родство (полей Хэмминга)", "seed_density": "стартовый засев"}

    # ------------------------------------------------------------- мир
    def n_species(self, cfg):
        return MAX_STRAINS

    def init_state(self, cfg, xp):
        rng = np.random.default_rng(cfg.seed_world)
        n = cfg.n
        stone_h = make_relief(cfg, rng, relief, margin=6)
        soil_h = np.zeros((n, n), np.int32)
        surf = stone_h + soil_h
        rel = (surf - surf.min()) / max(surf.max() - surf.min(), 1)
        mineral = np.round(cfg.mineral_per_col * (1 + cfg.lowland_bonus * (1 - rel))).astype(np.int32)

        G = np.asarray(cfg.genomes, np.int32).copy()
        founders = [i + 1 for i in range(MAX_STRAINS) if (G[i, :, F_ACT] != A_NOP).any()]
        if not founders:
            G = founder_table(); founders = list(range(1, len(FOUNDERS) + 1))
        names = list(FOUNDERS)
        registry = {}
        for k, sid in enumerate(founders):
            registry[sid] = {"parent": 0, "born": 0, "died": None, "peak": 0,
                             "changed": "основатель",
                             "name": names[k] if k < len(names) and sid == k + 1 else f"штамм {sid}"}

        species = np.zeros((n, n, n), np.uint8)
        energy = np.zeros((n, n, n), np.uint8)
        carry = np.zeros((n, n, n), np.uint8)
        direc = np.zeros((n, n, n), np.uint8)
        xs, ys = np.nonzero(rng.random((n, n)) < cfg.seed_density)
        for k, (x, y) in enumerate(zip(xs, ys)):
            z = surf[x, y]
            if z >= n:
                continue
            species[x, y, z] = founders[k % len(founders)]
            energy[x, y, z] = cfg.e_start
            carry[x, y, z] = 1
            direc[x, y, z] = int(rng.integers(0, 4))

        gx, gy, gz = np.meshgrid(np.arange(n, dtype=np.int32), np.arange(n, dtype=np.int32),
                                 np.arange(n, dtype=np.int32), indexing="ij")
        state = {
            "species": xp.asarray(species),
            "energy": xp.asarray(energy),
            "age": xp.zeros((n, n, n), np.uint8),
            "dir": xp.asarray(direc),
            "st": xp.zeros((n, n, n), np.uint8),
            "carry": xp.asarray(carry),
            "detritus": xp.zeros((n, n, n), np.int32),
            "light_prev": xp.zeros((n, n, n), np.uint8),
            "mineral": xp.asarray(mineral),
            "stone_h": xp.asarray(stone_h),
            "soil_h": xp.asarray(soil_h),
            "water_h": xp.zeros((n, n), np.int32),
            "wet": xp.zeros((n, n), np.uint8),
            "genomes": G,                                   # CPU: таблица штаммов
            "registry": registry,
            "lineage": [],
            "free_ids": [i for i in range(1, MAX_STRAINS + 1) if i not in registry],
            "rng_cpu": np.random.default_rng(cfg.seed_mut ^ 0x5bd1e995),
            "pops": [0] * MAX_STRAINS,
            "gen": 0,
            "gx": xp.asarray(gx), "gy": xp.asarray(gy), "gz": xp.asarray(gz),
            "cx": xp.arange(n, dtype=U32)[:, None, None],
            "cy": xp.arange(n, dtype=U32)[None, :, None],
            "cz": xp.arange(n, dtype=U32)[None, None, :],
            "stats": {},
        }
        cfg.genomes = G
        self._rebuild_tables(state, cfg, xp, founders)
        state["m_total"] = self.matter(state)
        return state, stone_h.copy()

    # --- таблицы штаммов ------------------------------------------------
    def _rebuild_tables(self, state, cfg, xp, ids=None):
        """LUT действий/состояний и матрица родства для штаммов `ids` (все — если None)."""
        G = state["genomes"]
        if "lut_a" not in state:
            state["lut_a"] = xp.zeros((MAX_STRAINS + 1, N_STATES, N_SENSOR), np.uint8)
            state["lut_s"] = xp.zeros((MAX_STRAINS + 1, N_STATES, N_SENSOR), np.uint8)
            state["kin_cpu"] = np.zeros((MAX_STRAINS + 1, MAX_STRAINS + 1), np.uint8)
        ids = list(state["registry"]) if ids is None else list(ids)
        for sid in ids:
            a, s = build_lut(G[sid - 1])
            state["lut_a"][sid] = xp.asarray(a)
            state["lut_s"][sid] = xp.asarray(s)
        kin = state["kin_cpu"]
        live = list(state["registry"])
        for sid in ids:
            for other in live:
                d = hamming(G[sid - 1], G[other - 1])
                kin[sid, other] = kin[other, sid] = int(d <= cfg.kin_thr)
        state["kin"] = xp.asarray(kin)
        # штаммы, которые ходят — для звука
        state["mobile"] = [sid for sid in live if (G[sid - 1, :, F_ACT] == A_MOVE).any()]

    def _free_strain(self, state, sid):
        state["genomes"][sid - 1] = EMPTY_RULE
        state["kin_cpu"][sid, :] = 0; state["kin_cpu"][:, sid] = 0

    # --- вещество ----------------------------------------------------------
    @staticmethod
    def matter(state):
        """Σ минералы + тела + карманы + детрит — константа мира."""
        from ..backend import to_cpu
        sp = to_cpu(state["species"])
        return (int(to_cpu(state["mineral"]).sum()) + int((sp > 0).sum())
                + int(to_cpu(state["carry"]).sum()) + int(to_cpu(state["detritus"]).sum()))

    # --- солнце ------------------------------------------------------------
    @staticmethod
    def sun(cfg, gen):
        """-> (высота 0..7, dx, dy, слоёв на сдвиг, сезонный предел 0..7)."""
        phase = gen % max(cfg.day_len, 1)
        elev = ELEV[phase * 32 // max(cfg.day_len, 1)]
        season = 7
        if cfg.year_len > 0:
            season = SEASON[(gen % cfg.year_len) * 16 // cfg.year_len]
        elev = min(elev, cfg.sun_max, season)
        dx, dy = AZIMUTH[phase * 8 // max(cfg.day_len, 1)]
        return elev, dx, dy, KSHIFT[elev], season

    def light_field(self, state, xp, absorb, elev, dx, dy, k):
        """Свет в каждой клетке 0..7: луч от солнца под наклоном, сдвиг на один
        столбец каждые k слоёв. Ночью (elev 0) — нули без прохода."""
        n = absorb.shape[0]
        if elev <= 0:
            return xp.zeros(absorb.shape, np.int32)
        gx, gy, gz = state["gx"], state["gy"], state["gz"]
        if k == 0 or (dx == 0 and dy == 0):
            cum = xp.cumsum(absorb[:, :, ::-1], axis=2)[:, :, ::-1] - absorb
            return xp.clip(elev - cum, 0, 7).astype(np.int32)
        S = (n - 1) // k + 1
        W = n + S
        zk = gz // k
        X = gx - dx * zk + (S if dx > 0 else 0)
        Y = gy - dy * zk + (S if dy > 0 else 0)
        sh = xp.zeros((W, W, n), np.int32)
        sh[X, Y, gz] = absorb
        cum = xp.cumsum(sh[:, :, ::-1], axis=2)[:, :, ::-1] - sh
        light_sh = xp.clip(elev - cum, 0, 7)
        return light_sh[X, Y, gz].astype(np.int32)

    # ------------------------------------------------------------- шаг
    def step(self, state, cfg, xp, correlate, gen):  # noqa: C901
        from ..backend import to_cpu
        n = cfg.n
        cx, cy, cz = state["cx"], state["cy"], state["cz"]
        cx2, cy2 = cx[:, :, 0], cy[:, :, 0]
        zz = cz.astype(np.int32)
        seed = cfg.seed_mut

        def h2(salt):
            return hash32(xp, cx2, cy2, 0, gen, seed ^ salt)

        def h3(salt):
            return hash32(xp, cx, cy, cz, gen, seed ^ salt)

        sp = state["species"].astype(np.int32)
        en = state["energy"].astype(np.int32)
        age = state["age"].astype(np.int32)
        dr = state["dir"].astype(np.int32)
        st = state["st"].astype(np.int32)
        carry = state["carry"].astype(np.int32)
        det = state["detritus"]
        mineral = state["mineral"]
        wet = state["wet"].astype(np.int32)
        stone_h, soil_h = state["stone_h"], state["soil_h"]
        surf = stone_h + soil_h
        hgt = zz - surf[:, :, None]                      # высота над поверхностью
        room = hgt >= 0
        alive = sp > 0

        # 1. климат
        elev, sdx, sdy, k, season = self.sun(cfg, gen)

        # 2. дождь и влага (двумерно, как в iron)
        rain = h2(S_RAIN) < thr(cfg.rain_rate)
        wet = xp.minimum(15, wet + xp.where(rain, cfg.rain_amount, 0))
        down, low = downhill(xp, surf)
        has_down = low < surf
        out = xp.where(has_down, wet >> 2, 0)
        inflow = xp.zeros_like(wet)
        for d, (dx, dy) in enumerate(DIRS):
            src_out = shift2(xp, out, dx, dy)
            src_dir = shift2(xp, down, dx, dy, fill=-1)
            inflow = inflow + xp.where(src_dir == d, src_out, 0)
        wet = xp.clip(wet - out + inflow, 0, 15)
        wet = xp.where(h2(S_DRY) < thr(cfg.dry_rate), xp.maximum(wet - 1, 0), wet)

        # 3. свет вдоль наклонного луча
        absorb = xp.where(alive, cfg.absorb, 0) + xp.where(room, 0, ABSORB_SOLID)
        light = self.light_field(state, xp, absorb.astype(np.int32), elev, sdx, sdy, k)
        dark = light < state["light_prev"].astype(np.int32)

        # 4. сенсоры
        K = state["kin"]
        nb_sp = [shift3(xp, sp, d) for d in range(N_DIR)]
        nb_solid = [shift3(xp, ~room, d, fill=True) for d in range(N_DIR)]
        nb_det = [shift3(xp, det > 0, d) for d in range(N_DIR)]
        kin_nb = [K[sp, s] for s in nb_sp]                    # 1 — сосед-родич
        ahead_sp = select_dir(xp, nb_sp, dr)
        ahead_solid = select_dir(xp, nb_solid, dr)
        ahead_det = select_dir(xp, nb_det, dr)
        ahead_kin = select_dir(xp, kin_nb, dr)
        ahead = xp.where(ahead_solid, AHEAD_SOLID,
                         xp.where(ahead_sp > 0, xp.where(ahead_kin > 0, AHEAD_KIN, AHEAD_FOREIGN),
                                  xp.where(ahead_det, AHEAD_DETRITUS, AHEAD_EMPTY)))
        kin_cnt = kin_nb[0]
        for s in kin_nb[1:]:
            kin_cnt = kin_cnt + s
        e_b = (en >= 16).astype(np.int32) + (en >= 48) + (en >= 96)
        m_col = (mineral >= 1).astype(np.int32) + (mineral >= 4) + (mineral >= 16)
        sensor = (light << SB_LIGHT) | (dark.astype(np.int32) << SB_DARK) | (e_b << SB_ENERGY) \
            | (carry << SB_CARRY) | (m_col[:, :, None] << SB_MINERAL) | (ahead << SB_AHEAD) \
            | ((kin_cnt > 2).astype(np.int32) << SB_KIN) | ((wet >= 4).astype(np.int32)[:, :, None] << SB_WET)
        sensor = xp.where(alive, sensor, 0)

        # 5. правила: один gather по таблице штамма
        act = state["lut_a"][sp, st, sensor].astype(np.int32)
        st_new = state["lut_s"][sp, st, sensor].astype(np.int32)
        act = xp.where(alive, act, A_NOP)

        # 6. действия на месте
        gain = xp.where(act == A_PHOTO, light, 0)
        cost = xp.zeros_like(en)
        # качать: столбец отдаёт не больше, чем у него есть; первыми — нижние
        pump = (act == A_PUMP) & (carry == 0) & (hgt <= cfg.pump_reach) & (mineral > 0)[:, :, None]
        cum = xp.cumsum(pump.astype(np.int32), axis=2)
        pump = pump & (cum <= mineral[:, :, None])
        mineral = mineral - pump.sum(axis=2)
        carry = xp.where(pump, 1, carry)
        cost = cost + xp.where(pump, cfg.e_pump, 0)
        # есть детрит здесь
        scav = (act == A_SCAVENGE) & (carry == 0) & (det > 0)
        det = det - scav.astype(np.int32)
        carry = xp.where(scav, 1, carry)
        gain = gain + xp.where(scav, cfg.e_detritus, 0)
        # повороты
        dr = xp.where(act == A_TURN_L, (dr + 1) % N_DIR, dr)
        dr = xp.where(act == A_TURN_R, (dr + N_DIR - 1) % N_DIR, dr)
        dormant = act == A_DORMANT
        lysis = act == A_LYSIS

        # 7. поедание: жертва выбирает одного из едоков, смотрящих на неё
        eat_off = [(act == A_EAT) & (dr == d) & (ahead_sp > 0) for d in range(N_DIR)]
        src_dir, eater = pull(xp, alive, eat_off, h3(S_EAT) % U32(N_DIR))
        eaten = src_dir >= 0
        # добыча едока: половина энергии жертвы; вещество тела — в карман, если пуст
        prey_e = xp.where(eaten, en >> 1, 0)
        eater_carry = from_src(xp, carry, src_dir)          # карман едока до добычи
        body_to_carry = eaten & (eater_carry == 0)
        # принести едоку: жертва стоит в направлении d от него, если у неё src_dir == OPP[d]
        eat_gain = xp.zeros_like(en); eat_m = xp.zeros_like(en)
        for d in range(N_DIR):
            got = shift3(xp, (src_dir == d), OPP[d])
            eat_gain = eat_gain + xp.where(got, shift3(xp, prey_e, OPP[d]), 0)
            eat_m = eat_m + xp.where(got, shift3(xp, body_to_carry.astype(np.int32), OPP[d]), 0)
        gain = gain + eat_gain
        carry = xp.where(eat_m > 0, 1, carry)
        # тело жертвы — в карман едока или в детрит; карман жертвы (включая
        # только что добытое, если её саму съели) — в детрит здесь же
        det = det + xp.where(eaten, carry + xp.where(body_to_carry, 0, 1), 0)
        sp = xp.where(eaten, 0, sp); en = xp.where(eaten, 0, en); carry = xp.where(eaten, 0, carry)
        alive = sp > 0

        # 8. движение тягой. Горизонтальный шаг в стену рельефа высотой в одну
        #    клетку — это шаг вверх (взобраться); край куба стеной не считается
        empty0 = (sp == 0) & room
        free_up = shift3(xp, empty0, 4)                            # надо мной свободно
        inside = [shift3(xp, xp.ones(sp.shape, bool), d, fill=False) for d in range(N_DIR)]
        want_move = (act == A_MOVE) & alive
        climb = xp.zeros(sp.shape, bool)
        for d in range(4):
            here = want_move & (dr == d) & nb_solid[d] & inside[d] & free_up & shift3(xp, free_up, d)
            climb = climb | here
        move_off = [want_move & (dr == d) & ~climb for d in range(N_DIR)]
        move_off[4] = move_off[4] | climb
        m_src, mover = pull(xp, empty0, move_off, h3(S_MOVE) % U32(N_DIR))
        moved = m_src >= 0
        new_sp = from_src(xp, sp, m_src)
        new_en = from_src(xp, en + gain - cost, m_src) - cfg.e_move - 1
        new_age = from_src(xp, age, m_src) + 1
        new_dr = from_src(xp, dr, m_src)
        new_st = from_src(xp, st_new, m_src)
        new_carry = from_src(xp, carry, m_src)
        # 9. деление тягой: цель — впереди или сверху
        can_div = alive & ~mover & (carry == 1) & (en + gain - cost >= cfg.e_div)
        div_off = [(can_div & (((act == A_DIV_FWD) & (dr == d)) | ((act == A_DIV_UP) & (d == 4))))
                   for d in range(N_DIR)]
        d_src, parent = pull(xp, empty0 & ~moved, div_off, h3(S_DIV) % U32(N_DIR))
        born = d_src >= 0
        child_sp = from_src(xp, sp, d_src)
        child_dr = from_src(xp, dr, d_src)
        # 10. передача родичу: энергия суммируется, вещество — тягой
        give_e = [(act == A_GIVE_E) & alive & (dr == d) & (ahead == AHEAD_KIN) & (en >= cfg.e_give) for d in range(N_DIR)]
        recv_e = xp.zeros_like(en)
        gave_e = xp.zeros(en.shape, bool)
        for d in range(N_DIR):
            recv_e = recv_e + xp.where(shift3(xp, give_e[OPP[d]], d), cfg.e_give, 0)
            gave_e = gave_e | give_e[d]
        give_m = [(act == A_GIVE_M) & alive & (dr == d) & (ahead == AHEAD_KIN) & (carry == 1) for d in range(N_DIR)]
        g_src, gaver = pull(xp, alive & (carry == 0), give_m, h3(S_GIVE) % U32(N_DIR))
        carry = xp.where(g_src >= 0, 1, carry)
        carry = xp.where(gaver, 0, carry)

        # 11. обмен и смерть у тех, кто остался на месте
        en = en + gain - cost + recv_e - xp.where(gave_e, cfg.e_give, 0)
        en = en - xp.where(parent, cfg.e_div_cost, 0)
        carry = xp.where(parent, 0, carry)
        upkeep = xp.where(dormant, 0, 1)
        en = xp.where(alive, en - upkeep, 0)
        age = xp.where(alive, age + 1 + xp.where(dormant, cfg.dormant_age, 0), 0)
        die = alive & ~mover & ((en <= 0) | (age >= cfg.max_age) | lysis)
        det = det + xp.where(die, 1 + carry, 0)
        sp = xp.where(die | mover, 0, sp); en = xp.where(die | mover, 0, en)
        carry = xp.where(die | mover, 0, carry); age = xp.where(die | mover, 0, age)
        st = xp.where(alive & ~die & ~mover, st_new, 0)
        # переехавшие
        sp = xp.where(moved, new_sp, sp); en = xp.where(moved, new_en, en)
        age = xp.where(moved, new_age, age); dr = xp.where(moved, new_dr, dr)
        st = xp.where(moved, new_st, st); carry = xp.where(moved, new_carry, carry)
        mdie = moved & ((en <= 0) | (age >= cfg.max_age))
        det = det + xp.where(mdie, 1 + carry, 0)
        sp = xp.where(mdie, 0, sp); en = xp.where(mdie, 0, en); carry = xp.where(mdie, 0, carry)
        # новорождённые
        sp = xp.where(born, child_sp, sp); en = xp.where(born, cfg.e_child, en)
        age = xp.where(born, 0, age); dr = xp.where(born, child_dr, dr)
        st = xp.where(born, 0, st); carry = xp.where(born, 0, carry)
        en = xp.clip(en, 0, 255)

        # 11a. тяжесть: клетка с пустотой под собой падает на одну (бесплатно);
        #      столбик падает по клетке за тик, снизу вверх
        alive2 = sp > 0
        empty1 = (sp == 0) & room
        fall_off = [xp.zeros(sp.shape, bool) for _ in range(N_DIR)]
        fall_off[5] = alive2 & shift3(xp, empty1, 5)
        f_src, faller = pull(xp, empty1, fall_off, h3(S_DIR) % U32(N_DIR))
        fell = f_src >= 0
        if bool(fell.any()):
            for name, arr in (("sp", sp), ("en", en), ("age", age), ("dr", dr), ("st", st), ("carry", carry)):
                moved_v = from_src(xp, arr, f_src)
                arr = xp.where(faller, 0, arr)
                arr = xp.where(fell, moved_v, arr)
                if name == "sp": sp = arr
                elif name == "en": en = arr
                elif name == "age": age = arr
                elif name == "dr": dr = arr
                elif name == "st": st = arr
                else: carry = arr

        # 12. абиотическое разложение: шанс ∝ количество детрита × влага × тепло
        hd = h3(S_DECAY).astype(np.int64)
        base = int(thr(cfg.decay_rate)) // 28
        mult = det * (4 + (wet >= 4).astype(np.int32)[:, :, None]) * season
        decay = (det > 0) & (hd < base * mult.astype(np.int64))
        det = det - decay.astype(np.int32)
        mineral = mineral + decay.sum(axis=2)

        # 13. мутации: часть новорождённых становится новыми штаммами (CPU, немного)
        n_new = 0
        if cfg.max_new_species > 0 and cfg.mutate > 0 and state["free_ids"] and bool(born.any()):
            hm = h3(S_MUT)
            mut_thr = thr(min(1.0, cfg.mutate))
            cand = born & (hm < mut_thr)
            if bool(cand.any()):
                idx = to_cpu(xp.argwhere(cand))
                hv = to_cpu(hm[cand])
                order = np.argsort(hv, kind="stable")
                sp_cpu = to_cpu(sp)
                new_ids = []
                for j in order[: cfg.max_new_species]:
                    if not state["free_ids"]:
                        break
                    x, y, z = (int(v) for v in idx[j])
                    parent_id = int(sp_cpu[x, y, z])
                    if parent_id == 0:
                        continue
                    g, what = self.mutate_genome(state["genomes"][parent_id - 1], state["rng_cpu"])
                    new_id = state["free_ids"].pop(0)
                    state["genomes"][new_id - 1] = g
                    state["registry"][new_id] = {"parent": parent_id, "born": gen, "died": None,
                                                 "peak": 1, "changed": what,
                                                 "name": f"#{new_id}"}
                    sp_cpu[x, y, z] = new_id
                    new_ids.append(new_id)
                if new_ids:
                    sp = xp.asarray(sp_cpu)
                    self._rebuild_tables(state, cfg, xp, new_ids)
                    n_new = len(new_ids)

        # 14. записать
        state["species"] = sp.astype(np.uint8)
        state["energy"] = en.astype(np.uint8)
        state["age"] = xp.minimum(age, 255).astype(np.uint8)
        state["dir"] = dr.astype(np.uint8)
        state["st"] = st.astype(np.uint8)
        state["carry"] = carry.astype(np.uint8)
        state["detritus"] = det
        state["mineral"] = mineral
        state["light_prev"] = light.astype(np.uint8)
        state["last_act"] = act.astype(np.uint8)
        state["last_sensor"] = sensor.astype(np.int32)
        state["wet"] = wet.astype(np.uint8)
        state["water_h"] = (wet // 6).astype(np.int32)
        state["gen"] = gen
        pops = self._pops(state, cfg, xp, gen)
        state["pops"] = pops
        # статистика для отладки и метрик
        nb = int(born.sum()); nd = int(die.sum()) + int(eaten.sum()) + int(mdie.sum())
        state["stats"] = {"alive": int(sum(pops)), "born": nb, "died": nd, "eaten": int(eaten.sum()),
                          "moved": int(moved.sum()), "fell": int(fell.sum()), "climbed": int(climb.sum()), "strains": len(state["registry"]),
                          "new_strains": n_new, "detritus": int(to_cpu(det).sum()),
                          "mineral": int(to_cpu(mineral).sum()), "sun": elev, "season": season,
                          "light_mean": float(to_cpu(light[alive]).mean()) if bool(alive.any()) else 0.0}
        return pops

    # ------------------------------------------------------------- мутации
    def mutate_genome(self, g, rng):
        """Одна локальная мутация. -> (новый геном, что изменилось)."""
        g = np.array(g, np.int32)
        live = [i for i in range(N_RULES) if g[i, F_ACT] != A_NOP]
        free = [i for i in range(N_RULES) if g[i, F_ACT] == A_NOP]
        op = int(rng.integers(0, 7))
        i = int(rng.choice(live)) if live else 0
        if op == 0:                                          # бит маски
            b = int(rng.integers(0, SENSOR_BITS)); g[i, F_CARE] ^= 1 << b; what = f"маска r{i}"
        elif op == 1:                                        # бит значения
            b = int(rng.integers(0, SENSOR_BITS)); g[i, F_VALUE] ^= 1 << b; what = f"условие r{i}"
        elif op == 2:                                        # действие
            g[i, F_ACT] = int(rng.integers(0, 14)); what = f"действие r{i}"
        elif op == 3:                                        # состояние
            if rng.random() < 0.5:
                g[i, F_STOUT] = int(rng.integers(0, N_STATES))
            else:
                g[i, F_STIN] = int(rng.integers(0, N_STATES))
            what = f"состояние r{i}"
        elif op == 4 and len(live) >= 2:                     # приоритет: поменять соседей
            j = min(i + 1, N_RULES - 1)
            g[[i, j]] = g[[j, i]]; what = f"порядок r{i}↔r{j}"
        elif op == 5 and free:                               # дупликация в свободный слот
            # копия — в первый свободный слот (ниже по приоритету): нейтральна,
            # пока одна из двух не разойдётся мутацией
            j = free[0]
            g[j] = g[i]; what = f"копия r{i}→r{j}"
        else:                                                # удаление
            if len(live) > 1:
                g[i] = EMPTY_RULE; what = f"удалено r{i}"
            else:
                b = int(rng.integers(0, SENSOR_BITS)); g[i, F_CARE] ^= 1 << b; what = f"маска r{i}"
        return g, what

    # ------------------------------------------------------------- население
    def _pops(self, state, cfg, xp, gen):
        from ..backend import to_cpu
        counts = np.bincount(to_cpu(state["species"]).ravel(), minlength=MAX_STRAINS + 1)[1:]
        reg = state["registry"]
        freed = []
        for sid in list(reg):
            c = int(counts[sid - 1])
            if c > reg[sid]["peak"]:
                reg[sid]["peak"] = c
            if c == 0 and gen > 0 and reg[sid]["died"] is None:
                reg[sid]["died"] = gen
                state["lineage"].append({"id": sid, **reg.pop(sid)})
                state["free_ids"].append(sid)
                self._free_strain(state, sid)
                freed.append(sid)
        if freed:
            state["kin"] = xp.asarray(state["kin_cpu"])
            state["mobile"] = [s for s in state["mobile"] if s not in freed]
        return [int(c) for c in counts]

    # ------------------------------------------------------------- интерфейс
    def species_names(self, cfg, state=None):
        names = [""] * MAX_STRAINS
        if state is None:
            for i, nm in enumerate(FOUNDERS):
                names[i] = nm
            return names
        for sid, r in state["registry"].items():
            if r["parent"] == 0:
                names[sid - 1] = r.get("name", f"штамм {sid}")
            else:
                names[sid - 1] = f"#{sid} ← #{r['parent']} ({r.get('changed', '?')}, пок. {r['born']})"
        return names

    def species_colors(self, cfg, state=None):
        return [_hsl(i) for i in range(MAX_STRAINS)]

    def mobile_species(self, cfg, state=None):
        if state is None:
            G = np.asarray(cfg.genomes)
            return [i + 1 for i in range(MAX_STRAINS) if (G[i, :, F_ACT] == A_MOVE).any()]
        return list(state.get("mobile", []))

    def world_params(self):
        return self.WORLD_PARAMS

    SUMMARY_FIELDS = ("rules", "cond", "photo", "pump", "move", "eat", "divide", "give")
    SUMMARY_LABELS = {"rules": "правил", "cond": "с условием", "photo": "фотосинтез", "pump": "качать",
                      "move": "шаг", "eat": "съесть/детрит", "divide": "делиться", "give": "отдать"}

    def genome_summary(self, g):
        a = g[:, F_ACT]
        live = a != A_NOP
        return [int(live.sum()), int((live & (g[:, F_CARE] != 0)).sum()), int((a == A_PHOTO).sum()),
                int((a == A_PUMP).sum()), int((a == A_MOVE).sum()),
                int(((a == A_EAT) | (a == A_SCAVENGE)).sum()),
                int(((a == A_DIV_FWD) | (a == A_DIV_UP)).sum()),
                int(((a == A_GIVE_E) | (a == A_GIVE_M)).sum())]

    def to_json(self, cfg, state=None):
        G = np.asarray(cfg.genomes if state is None else state["genomes"])
        ids = sorted(state["registry"]) if state else [i + 1 for i in range(len(FOUNDERS))]
        names = self.species_names(cfg, state)
        return {
            "engine": self.name,
            "fields": list(self.SUMMARY_FIELDS), "labels": dict(self.SUMMARY_LABELS),
            "ranges": {k: [0, 32, 1] for k in self.SUMMARY_FIELDS},
            "ids": ids,
            "names": [names[i - 1] for i in ids],
            "colors": [_hsl(i - 1) for i in ids],
            "genomes": [self.genome_summary(G[i - 1]) for i in ids],
            "programs": {int(i): [rule_text(r) for r in G[i - 1] if r[F_ACT] != A_NOP] for i in ids},
            "sensors": SENSOR_LABELS, "actions": list(ACTION_NAMES[:14]),
            "world": {k: getattr(cfg, k) for k in self.WORLD_PARAMS},
            "world_labels": self.WORLD_LABELS, "world_ranges": self.WORLD_RANGES,
            "fixed_genes": list(self.SUMMARY_FIELDS),
            "species_total": (len(state["lineage"]) + len(state["registry"])) if state else len(ids),
            "lineage_tail": (state["lineage"][-30:] if state else []),
            "starters": self.starters_json(cfg),
            "reseed": seeding_json(cfg),
            "mobile": self.mobile_species(cfg, state),
            "stats": (state.get("stats", {}) if state else {}),
            "m_total": (state.get("m_total") if state else None),
            "iron": True,
        }

    GENE_DOCS = {
        "rules": "Сколько правил включено (из 32). Геном — упорядоченный список; первое совпавшее выигрывает.",
        "cond": "Сколько правил смотрят хоть на один сенсор. Растёт — эволюция вкладывается в реакцию на среду.",
        "photo": "Правил с действием «фотосинтез»: энергия = свет в клетке.",
        "pump": "Правил «качать вещество» из столбца под собой (не выше pump_reach).",
        "move": "Правил «шаг вперёд». Штамм с ними считается подвижным (звук: шаги).",
        "eat": "Правил «съесть впереди» и «есть детрит здесь».",
        "divide": "Правил деления (вперёд/вверх). Нужны карман с веществом и энергия ≥ порога.",
        "give": "Правил передачи энергии/вещества родичу впереди — зародыш многоклеточности.",
    }

    def gene_docs(self):
        return dict(self.GENE_DOCS)

    def apply_genomes(self, cfg, state, genomes, xp, ids=None):
        raise ValueError("геном ботов — список правил, а не числа: ползунками его не править; "
                         "ответвляй штамм (мутация) или меняй основателей в коде")

    def fork_species(self, cfg, state, sid, genome, xp, gen=0, share=0.3):
        from ..backend import to_cpu
        reg = state["registry"]
        if sid not in reg:
            raise ValueError(f"штамм #{sid} не живёт — ответвлять не от чего")
        if not state["free_ids"]:
            raise ValueError("свободных номеров штаммов не осталось: подожди, пока кто-нибудь вымрет")
        g, what = self.mutate_genome(state["genomes"][sid - 1], state["rng_cpu"])
        species = to_cpu(state["species"])
        mine = np.argwhere(species == sid)
        if len(mine) == 0:
            raise ValueError(f"у штамма #{sid} нет живых клеток")
        new_sid = state["free_ids"].pop(0)
        state["genomes"][new_sid - 1] = g
        reg[new_sid] = {"parent": int(sid), "born": int(gen), "died": None, "peak": 1,
                        "changed": f"конструктор: {what}", "name": f"#{new_sid}"}
        k = max(1, int(round(len(mine) * float(min(max(share, 0.0), 1.0)))))
        pick = mine[state["rng_cpu"].choice(len(mine), size=min(k, len(mine)), replace=False)]
        species = species.copy()
        species[pick[:, 0], pick[:, 1], pick[:, 2]] = new_sid
        state["species"] = xp.asarray(species)
        self._rebuild_tables(state, cfg, xp, [new_sid])
        cfg.genomes = state["genomes"]
        return int(new_sid), int(len(pick))

    def randomize(self, cfg, rng):
        """Основатели с несколькими случайными мутациями каждый."""
        G = founder_table()
        for i in range(len(FOUNDERS)):
            for _ in range(int(rng.integers(1, 4))):
                G[i], _ = self.mutate_genome(G[i], rng)
        return G

    # ------------------------------------------------------------- засев
    def seed(self, state, cfg, xp, rng, count=None, gen=0):
        """Подсадить основателей на поверхность. Вещество берётся из столбца —
        баланс мира не нарушается; где минералов нет, не сажаем."""
        from ..backend import to_cpu
        n = cfg.n
        count = int(count if count is not None else cfg.reseed_count)
        rng_cpu = np.random.default_rng((cfg.seed_mut ^ 0x1234) + gen)
        species = to_cpu(state["species"]).copy(); energy = to_cpu(state["energy"]).copy()
        carry = to_cpu(state["carry"]).copy(); mineral = to_cpu(state["mineral"]).copy()
        surf = to_cpu(state["stone_h"] + state["soil_h"])
        G = state["genomes"]
        founders = [i + 1 for i in range(len(FOUNDERS))]
        for sid in founders:
            if sid not in state["registry"]:
                G[sid - 1] = genome_from_rules(list(FOUNDERS.values())[sid - 1])
                state["registry"][sid] = {"parent": 0, "born": gen, "died": None, "peak": 0,
                                          "changed": "подсев", "name": list(FOUNDERS)[sid - 1]}
                if sid in state["free_ids"]:
                    state["free_ids"].remove(sid)
        self._rebuild_tables(state, cfg, xp, founders)
        planted = 0
        xs = rng_cpu.integers(0, n, count); ys = rng_cpu.integers(0, n, count)
        for k, (x, y) in enumerate(zip(xs, ys)):
            z = surf[x, y]
            if z >= n or species[x, y, z] or mineral[x, y] < 2:
                continue
            species[x, y, z] = founders[k % len(founders)]
            energy[x, y, z] = cfg.e_start; carry[x, y, z] = 1
            mineral[x, y] -= 2
            planted += 1
        state["species"] = xp.asarray(species); state["energy"] = xp.asarray(energy)
        state["carry"] = xp.asarray(carry); state["mineral"] = xp.asarray(mineral)
        state["last_reseed"] = gen
        return planted

    def starters_json(self, cfg):
        return [{"i": i + 1, "name": nm, "habitat": "поверхность", "on": True}
                for i, nm in enumerate(FOUNDERS)]


RULES = BotsRules()
