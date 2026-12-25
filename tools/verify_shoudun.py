"""首墩实机配置的物料守恒及断供回归。"""
import json
from verify_workspace import ROOT, call

model = json.loads((ROOT / "godot/data/shoudun.json").read_text(encoding="utf8"))
base = model["request"]
products = {item for group in base["groups"] for item in group}
assert len(products) == 27 and len(model["banks"]) == 9


def run(label, **changes):
    req = {**base, **changes}
    res = call("SimulateShoudunMessage", req)
    assert "filled" in res, res
    made = {k: v for k, v in res["filled"].items() if v}
    print(label, len(made), sum(made.values()), res["blockedSeconds"],
          res["clears"], sum(res["discarded"].values()), flush=True)
    assert sum(made.values()) <= req["seconds"] // 2
    for item in products:
        before = req["stock"].get(item, 0) + made.get(item, 0)
        after = sum(res[key].get(item, 0) for key in ("stock", "buffered", "discarded"))
        assert before == after, (item, before, after)
    return res, made


if __name__ == "__main__":
    observed, real = run("sample", stock=model["observedStock"], infinite=base["infinite"][:2])
    print("sample usage",observed["used"], "buffered",sum(observed["buffered"].values()))
    assert set(real) == products
    assert observed["used"]["item_iron_bottle"] <= observed["cycles"]["dismantler_iron_sewage_1"]
    day, filled = run("day")
    assert set(filled) == products and all(day["clears"])
    print("buffered", sum(day["buffered"].values()), "range", min(filled.values()), max(filled.values()))
    _, dry = run("dry", water=False, seconds=3600)
    assert all(k.endswith(("_acid", "_copper", "_copper_enr")) for k in dry)
    _, neutral = run("acid off", acid=False, seconds=3600)
    assert neutral and not any(k.endswith(("_acid", "_copper", "_copper_enr")) for k in neutral)
    _, empty = run("empty", infinite=[], seconds=3600)
    assert not empty
    _, recycled = run("recovery", infinite=[k for k in base["infinite"] if not k.endswith("_bottle")], seconds=3600)
    assert recycled and all(k.startswith("item_fbottle_iron_") for k in recycled)
    full = dict.fromkeys(products, 90000)
    clear, _ = run("overflow", stock=full, seconds=86400)
    assert sum(clear["discarded"].values()) > 0
    keep, _ = run("auto off", stock=full, seconds=86400, autoClear=False)
    assert not any(keep["clears"]) and not any(keep["discarded"].values())
    _, week = run("week", seconds=604800)
    assert set(week) == products
