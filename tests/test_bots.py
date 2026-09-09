"""Движок «боты»: что обязано быть верно.

  * вещество замкнуто: минералы + тела + карманы + детрит — константа, до
    единицы, каждое поколение (главный инвариант мира);
  * состояние — только целые; тот же сид → тот же мир бит-в-бит;
  * таблица правил: первое совпавшее выигрывает, маска «всё равно» работает,
    состояние читается и пишется;
  * солнце: ночью нули, в полдень 7 наверху, клетка под клеткой темнее, косой
    луч даёт тень в соседний столбец;
  * мир живёт тысячу поколений, штаммы рождаются и вымирают, родословная
    ветвится; поедание, движение и деление случаются.
"""

import numpy as np
import pytest

from life_cube.backend import get_backend
from life_cube.engines import get_rules
from life_cube.engines import bots as B


def world(n=32, gens=200, seed=20260904, gpu=False, **kw):
    R = get_rules("bots")
    cfg = R.make_config(n=n, seed_world=seed, seed_mut=seed, **kw)
    xp, corr, _ = get_backend(gpu)
    st, _ = R.init_state(cfg, xp)
    pops = []
    for g in range(1, gens + 1):
        pops.append(R.step(st, cfg, xp, corr, g))
    return R, cfg, st, pops


def test_registered():
    from life_cube.engines import list_engines
    assert "bots" in {e["name"] for e in list_engines()}


# ------------------------------------------------------------------ правила
def test_lut_first_match_wins_and_wildcards():
    g = B.genome_from_rules([
        B.rule(B.A_EAT, ahead=B.AHEAD_FOREIGN),
        B.rule(B.A_SCAVENGE, st_in=1, st_out=0),
        B.rule(B.A_MOVE, st_out=1, ahead=B.AHEAD_DETRITUS),
        B.rule(B.A_PUMP, carry=0, mineral=(2, 2)),        # только старший бит
        B.rule(B.A_PHOTO),
    ])
    act, nst = B.build_lut(g)
    s = lambda **k: B.rule(0, **k)[1]  # noqa: E731
    assert act[0, s(ahead=B.AHEAD_FOREIGN)] == B.A_EAT
    assert act[3, s(ahead=B.AHEAD_FOREIGN, light=7, wet=1)] == B.A_EAT     # остальное — всё равно
    assert act[1, 0] == B.A_SCAVENGE and nst[1, 0] == 0                     # по состоянию
    assert act[0, 0] == B.A_PHOTO and nst[0, 0] == 0                        # состояние не тронуто
    assert act[0, s(ahead=B.AHEAD_DETRITUS)] == B.A_MOVE and nst[0, s(ahead=B.AHEAD_DETRITUS)] == 1
    assert act[0, s(mineral=2)] == B.A_PUMP and act[0, s(mineral=3)] == B.A_PUMP
    assert act[0, s(mineral=1)] == B.A_PHOTO                                # младший бит не в маске
    assert act[0, s(mineral=2, carry=1)] == B.A_PHOTO
    # пустой геном — всегда «ждать»
    a0, _ = B.build_lut(B.genome_from_rules([]))
    assert (a0 == B.A_WAIT).all()


def test_rule_text_roundtrip_readable():
    r = B.rule(B.A_DIV_FWD, st_in=2, st_out=3, energy=3, ahead=B.AHEAD_EMPTY)
    t = B.rule_text(r)
    assert "energy=3" in t and "ahead=0" in t and "st=2" in t and "делиться вперёд" in t and "st:=3" in t


def test_mutation_is_local():
    rng = np.random.default_rng(1)
    g0 = B.founder_table()[0]
    for _ in range(200):
        g1, what = B.RULES.mutate_genome(g0, rng)
        assert g1.shape == g0.shape
        assert B.hamming(g0, g1) <= 2 * B.N_FIELDS, what     # не больше двух правил
        assert (g1[:, B.F_ACT] != B.A_NOP).any()             # живое правило остаётся


# ------------------------------------------------------------------ инварианты
def test_matter_conserved_every_generation():
    R = get_rules("bots")
    cfg = R.make_config(n=24)
    xp, corr, _ = get_backend(False)
    st, _ = R.init_state(cfg, xp)
    m0 = st["m_total"]
    assert m0 > 0
    for g in range(1, 401):
        R.step(st, cfg, xp, corr, g)
        assert R.matter(st) == m0, f"поколение {g}: вещество {R.matter(st)} ≠ {m0}"
    assert st["stats"]["born"] + st["stats"]["died"] + st["stats"]["moved"] >= 0
    # хотя бы раз что-то умерло/съедено/родилось — иначе тест ничего не проверял
    assert int(st["detritus"].sum()) > 0


def test_state_is_integer_only():
    _, _, st, _ = world(n=16, gens=5)
    for k, v in st.items():
        if hasattr(v, "dtype"):
            assert v.dtype.kind in "uib", f"{k}: {v.dtype}"


def test_same_seed_same_world_bit_for_bit():
    _, _, a, pa = world(n=24, gens=80)
    _, _, b, pb = world(n=24, gens=80)
    assert pa == pb
    for k in ("species", "energy", "age", "dir", "st", "carry", "detritus", "mineral", "wet", "light_prev"):
        assert np.array_equal(np.asarray(a[k]), np.asarray(b[k])), k
    assert a["registry"].keys() == b["registry"].keys()


def test_different_seed_different_world():
    _, _, a, _ = world(n=24, gens=40, seed=1)
    _, _, b, _ = world(n=24, gens=40, seed=2)
    assert not np.array_equal(np.asarray(a["species"]), np.asarray(b["species"]))


def test_gpu_matches_cpu_if_available():
    try:
        import cupy  # noqa: F401
        cupy.cuda.runtime.getDeviceCount()
    except Exception:
        pytest.skip("нет GPU")
    _, _, a, pa = world(n=24, gens=60)
    _, _, b, pb = world(n=24, gens=60, gpu=True)
    assert pa == pb
    for k in ("species", "energy", "carry", "detritus", "mineral"):
        assert np.array_equal(np.asarray(a[k]), np.asarray(b[k].get()), k)


# ------------------------------------------------------------------ солнце
def test_sun_walks_and_night_is_dark():
    R = get_rules("bots")
    cfg = R.make_config(n=16, day_len=64)
    elevs = [R.sun(cfg, g)[0] for g in range(64)]
    assert min(elevs) == 0 and max(elevs) == 7
    # плавно: соседние значения отличаются не больше чем на 1
    assert all(abs(a - b) <= 1 for a, b in zip(elevs, elevs[1:]))
    az = {R.sun(cfg, g)[1:3] for g in range(64)}
    assert len(az) == 8
    # сезон режет полдень
    cfg2 = R.make_config(n=16, day_len=64, year_len=640)
    assert max(R.sun(cfg2, g)[0] for g in range(64)) <= 3        # зима в начале года
    assert max(R.sun(cfg2, g)[0] for g in range(320, 384)) == 7  # лето


def test_light_shadows_vertical_and_slanted():
    R = get_rules("bots")
    cfg = R.make_config(n=16, seed_density=0.0, stone_fraction=0.1)
    xp, corr, _ = get_backend(False)
    st, _ = R.init_state(cfg, xp)
    n = cfg.n
    absorb = xp.zeros((n, n, n), np.int32)
    absorb[8, 8, 10] = 1
    # вертикальный полдень
    light = R.light_field(st, xp, absorb, 7, 0, 0, 0)
    assert light[8, 8, 15] == 7 and light[8, 8, 9] == 6 and light[8, 8, 10] == 7
    assert light[7, 8, 9] == 7
    # косой луч: тень падает в соседний столбец на k слоёв ниже
    light = R.light_field(st, xp, absorb, 3, 1, 0, 2)
    assert light[8, 8, 9] == 3                       # прямо под клеткой — не в тени
    shaded = np.argwhere(np.asarray(light) < 3)
    assert len(shaded) > 0 and (shaded[:, 0] != 8).any()
    # ночь — нули без прохода
    assert int(R.light_field(st, xp, absorb, 0, 1, 0, 1).sum()) == 0


# ------------------------------------------------------------------ жизнь
def test_world_lives_and_evolves():
    R, cfg, st, pops = world(n=32, gens=1000)
    assert sum(pops[-1]) > 50, "мир вымер"
    # население колеблется с солнцем, но не обнуляется
    assert min(sum(p) for p in pops[200:]) > 20
    # штаммы рождались и вымирали
    assert len(st["lineage"]) > 5
    assert len(st["registry"]) > 3
    assert any(r["parent"] > 0 for r in st["registry"].values()), "ни одного мутанта не живёт"
    # детрит не съел мир
    assert int(st["detritus"].sum()) < 0.7 * st["m_total"]


def test_actions_happen():
    R = get_rules("bots")
    cfg = R.make_config(n=32)
    xp, corr, _ = get_backend(False)
    st, _ = R.init_state(cfg, xp)
    tot = {"born": 0, "eaten": 0, "moved": 0, "died": 0, "fell": 0}
    for g in range(1, 500):
        R.step(st, cfg, xp, corr, g)
        for k in tot:
            tot[k] += st["stats"][k]
    assert all(v > 0 for v in tot.values()), tot


def test_eating_transfers_body_and_energy():
    R = get_rules("bots")
    cfg = R.make_config(n=16, seed_density=0.0, stone_fraction=0.1)
    xp, corr, _ = get_backend(False)
    st, _ = R.init_state(cfg, xp)
    surf = st["stone_h"] + st["soil_h"]
    x, y = 8, 8
    z = int(surf[x, y])
    st["species"][x, y, z] = 2; st["energy"][x, y, z] = 100; st["dir"][x, y, z] = 0; st["carry"][x, y, z] = 0
    st["species"][x + 1, y, z] = 1; st["energy"][x + 1, y, z] = 60; st["carry"][x + 1, y, z] = 1
    m0 = R.matter(st)
    R.step(st, cfg, xp, corr, 40)              # день
    assert st["species"][x + 1, y, z] == 0     # съедена
    assert st["carry"][x, y, z] == 1           # тело — в карман едока
    assert st["detritus"][x + 1, y, z] == 1    # карман жертвы — в детрит
    assert st["energy"][x, y, z] > 100         # половина энергии жертвы
    assert R.matter(st) == m0


def test_fork_and_panel():
    R, cfg, st, _ = world(n=24, gens=30)
    xp, _, _ = get_backend(False)
    j = R.to_json(cfg, st)
    assert j["engine"] == "bots" and j["ids"] and len(j["programs"]) == len(j["ids"])
    assert all(len(p) > 0 for p in j["programs"].values())
    sid = j["ids"][0]
    new_sid, k = R.fork_species(cfg, st, sid, None, xp, gen=30, share=0.5)
    assert new_sid in st["registry"] and k >= 1
    assert st["registry"][new_sid]["parent"] == sid
    with pytest.raises(ValueError):
        R.apply_genomes(cfg, st, [[1, 2, 3]], xp)
