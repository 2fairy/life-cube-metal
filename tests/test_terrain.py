"""Рельеф: пять генераторов, общие для лишайника, склона, железа и ботов.

  * вариант 0 — родная гора движка, старые сиды дают прежний мир бит-в-бит;
  * плоскость ровная, шум/холмы/хребет — нет, и они разные у разных сидов;
  * высоты целые, в пределах дна и потолка, форма (n, n);
  * каждый движок с картами высот создаёт мир и живёт несколько поколений на
    каждом рельефе.
"""

import numpy as np
import pytest

from life_cube.backend import get_backend
from life_cube.engines import get_rules
from life_cube.engines.iron import relief as iron_hill
from life_cube.terrain import TERRAIN_NAMES, make_relief, value_noise

ENGINES = ("lichen", "slope", "iron", "bots")


def _cfg(engine, **kw):
    R = get_rules(engine)
    kw.setdefault("n", 32)
    return R, R.make_config(**kw)


def test_value_noise_range_and_determinism():
    a = value_noise(48, np.random.default_rng(5), base_cells=3, ridged=0.4)
    b = value_noise(48, np.random.default_rng(5), base_cells=3, ridged=0.4)
    assert a.shape == (48, 48) and a.min() == 0 and abs(a.max() - 1) < 1e-6
    assert np.array_equal(a, b)


@pytest.mark.parametrize("kind", range(len(TERRAIN_NAMES)))
def test_relief_shape_and_bounds(kind):
    R, cfg = _cfg("iron", terrain=kind)
    h = make_relief(cfg, np.random.default_rng(1), iron_hill, margin=6)
    assert h.shape == (32, 32) and h.dtype == np.int32
    assert h.min() >= cfg.floor and h.max() <= 32 - 6
    if kind == 1:
        assert h.min() == h.max() == cfg.floor
    else:
        assert h.max() > h.min()


def test_hill_is_untouched_and_random_kinds_differ_by_seed():
    R, cfg = _cfg("iron", terrain=0)
    assert np.array_equal(make_relief(cfg, np.random.default_rng(7), iron_hill),
                          iron_hill(cfg, np.random.default_rng(7)))
    for kind in (2, 3, 4):
        R, cfg = _cfg("iron", terrain=kind)
        a = make_relief(cfg, np.random.default_rng(1), iron_hill)
        b = make_relief(cfg, np.random.default_rng(2), iron_hill)
        c = make_relief(cfg, np.random.default_rng(1), iron_hill)
        assert not np.array_equal(a, b), kind
        assert np.array_equal(a, c), kind


def test_noise_scale_follows_hill_radius():
    """Меньше радиус — мельче детали: средний перепад между соседями больше."""
    step = {}
    for radius in (0.3, 1.2):
        R, cfg = _cfg("iron", terrain=2, hill_radius=radius, hill_roughness=0.0, n=64)
        h = make_relief(cfg, np.random.default_rng(3), iron_hill).astype(float)
        step[radius] = float(np.abs(np.diff(h, axis=0)).mean() + np.abs(np.diff(h, axis=1)).mean())
    assert step[0.3] > step[1.2]


@pytest.mark.parametrize("engine", ENGINES)
@pytest.mark.parametrize("kind", range(len(TERRAIN_NAMES)))
def test_engines_live_on_every_terrain(engine, kind):
    R, cfg = _cfg(engine, terrain=kind)
    xp, corr, _ = get_backend(False)
    st, rel = R.init_state(cfg, xp)
    assert rel.shape == (32, 32)
    if kind == 1:
        assert int(np.asarray(st["stone_h"]).max()) == cfg.floor
    for g in range(1, 6):
        pops = R.step(st, cfg, xp, corr, g)
    assert sum(pops) > 0, f"{engine} на рельефе «{TERRAIN_NAMES[kind]}» вымер за 5 поколений"
    j = R.to_json(cfg, st)
    assert "terrain" in j["world"] and "terrain" in j["world_ranges"]
