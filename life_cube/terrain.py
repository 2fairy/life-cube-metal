"""Рельеф для движков с картами высот: гора, плоскость, шум, холмы, хребет.

Одна и та же гора посреди куба — однообразно. Параметр мира `terrain`
выбирает генератор, общий для «лишайника», «склона», «железа» и «ботов»:

  0 — гора: родной генератор движка (оставлен нетронутым, чтобы старые сиды
      давали прежний мир бит-в-бит);
  1 — плоскость: дно на высоте `floor`, вся поверхность одинакова;
  2 — шум: многооктавный шум значений, `hill_radius` — размер деталей
      (меньше радиус — мельче холмы), `hill_roughness` — доля острых гребней;
  3 — холмы: от двух до шести случайных гор разной высоты и ширины;
  4 — хребет: гряда под случайным углом через случайную точку, со складками.

Высоты целые, от `floor` до `n - margin`; амплитуда — `stone_fraction · n`,
как у горы. Случайность — из `rng` мира (`seed_world`): тот же сид — тот же
рельеф. Рельеф считается один раз при создании мира, поэтому float здесь
допустим и для «железа».
"""

import numpy as np

TERRAIN_NAMES = ("гора", "плоскость", "шум", "холмы", "хребет")
TERRAIN_LABEL = "рельеф: 0 гора / 1 плоско / 2 шум / 3 холмы / 4 хребет"
TERRAIN_RANGE = [0, 4, 1]


def value_noise(n, rng, base_cells=2, octaves=4, ridged=0.0, persistence=0.5):
    """Многооктавный шум значений на решётке n×n в диапазоне 0..1."""
    field_ = np.zeros((n, n), np.float32)
    amp, total = 1.0, 0.0
    for octave in range(octaves):
        cells = max(2, int(base_cells * 2 ** octave))
        g = rng.normal(0, 1, (cells + 1, cells + 1)).astype(np.float32)
        ys = np.linspace(0, cells, n, endpoint=False)
        i0 = np.floor(ys).astype(int)
        t = (ys - i0).astype(np.float32)
        t = t * t * (3 - 2 * t)
        a = g[i0][:, i0] * (1 - t)[:, None] * (1 - t)[None, :]
        b = g[i0 + 1][:, i0] * t[:, None] * (1 - t)[None, :]
        c = g[i0][:, i0 + 1] * (1 - t)[:, None] * t[None, :]
        d = g[i0 + 1][:, i0 + 1] * t[:, None] * t[None, :]
        o = a + b + c + d
        if ridged > 0:
            o = (1 - ridged) * o + ridged * (1.0 - 2.0 * np.abs(o))
        field_ += amp * o
        total += amp
        amp *= persistence
    field_ /= max(total, 1e-6)
    lo, hi = float(field_.min()), float(field_.max())
    return (field_ - lo) / max(hi - lo, 1e-6)


def _bump(xx, yy, cx, cy, radius, power=1.1):
    r = np.hypot(xx - cx, yy - cy) / max(radius, 1e-6)
    return np.clip(1.0 - r ** 2, 0, 1) ** power


def make_relief(cfg, rng, hill_fn, margin=8):
    """Карта высот камня (n, n) int32 по `cfg.terrain`. `hill_fn(cfg, rng)` —
    родной генератор горы движка (вариант 0)."""
    kind = int(getattr(cfg, "terrain", 0))
    if kind <= 0:
        return hill_fn(cfg, rng)
    n = int(cfg.n)
    floor = int(getattr(cfg, "floor", 2))
    top = max(floor + 1, n - margin)
    H = max(3.0, float(cfg.stone_fraction) * n) - floor
    radius = float(getattr(cfg, "hill_radius", 0.8))
    rough = float(getattr(cfg, "hill_roughness", 0.3))
    xx, yy = np.meshgrid(np.arange(n), np.arange(n), indexing="ij")

    if kind == 1:
        return np.full((n, n), floor, np.int32)

    if kind == 2:
        base = max(2, int(round(2.0 / max(radius, 0.1))))
        f = value_noise(n, rng, base_cells=base, octaves=3, ridged=min(rough, 0.9), persistence=0.4)
        f = f ** 1.6                     # больше низин, реже пики — есть куда стекать почве
        h = floor + H * f
    elif kind == 3:
        k = int(rng.integers(2, 7))
        f = np.zeros((n, n), np.float32)
        for _ in range(k):
            cx, cy = rng.uniform(0.15 * n, 0.85 * n, 2)
            rad = rng.uniform(0.25, 0.55) * n * radius
            hh = rng.uniform(0.4, 1.0)
            f = np.maximum(f, hh * _bump(xx, yy, cx, cy, rad))
        f = f * (1 + rough * (value_noise(n, rng, base_cells=4, octaves=3) - 0.5) * f)
        h = floor + H * f
    else:
        ang = rng.uniform(0, np.pi)
        px, py = rng.uniform(n * 0.3, n * 0.7, 2)
        d = np.abs((xx - px) * np.sin(ang) - (yy - py) * np.cos(ang))
        w = max(2.0, n * 0.5 * radius * 0.5)
        f = np.clip(1.0 - (d / w) ** 2, 0, 1) ** 1.2
        # высота вдоль гряды гуляет, чтобы были седловины и пики
        along = (xx - px) * np.cos(ang) + (yy - py) * np.sin(ang)
        f = f * (0.75 + 0.25 * np.sin(along / (n / 6.0) + rng.uniform(0, 6)))
        f = f * (1 + rough * (value_noise(n, rng, base_cells=4, octaves=3) - 0.5) * f)
        h = floor + H * f

    return np.clip(np.round(h), floor, top).astype(np.int32)
