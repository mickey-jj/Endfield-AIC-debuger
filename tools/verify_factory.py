"""Public Scala bridge regressions for the editable factory canvas."""
from copy import deepcopy
import json

from verify_workspace import ROOT, call


def run(layout, seconds=10, changes=None):
    options = dict(seconds=seconds, order="DrainFirst", changes=changes or [], portCursor=None, cellDelayMs=None)
    result = call("SimulateBlueprintMessage", dict(revision=1, layout=layout, options=options))
    assert result["trace"], result["diagnosis"]
    return result["trace"]


def check(layout):
    return call("DiagnoseBlueprintMessage", dict(revision=1, layout=layout))


def main():
    presets = call("GetPresetsMessage", {})
    layouts = [p["layout"] for p in presets["modularLines"] + presets["techLab"]]
    line = deepcopy(next(l for l in layouts if {d["id"] for d in l["devices"]} == {"furnace", "ore-feed", "product"}))
    furnace = next(d for d in line["devices"] if d["id"] == "furnace")
    ore, ingot = "item_iron_ore", "item_iron_nugget"
    furnace.update(recipeIds=[], bufferCapacity=500)
    expected = run(line)
    furnace.update(recipeIds=["furnance_quartz_enr_1"], portItems={"o1": "item_copper_nugget"})
    assert run(line) == expected
    assert expected["samples"][-1]["produced"][ingot] > 0
    assert next(d for d in expected["devices"] if d["id"] == "furnace")["capacity"] == 50
    assert any([ingot] in s["lineItems"].values() for s in expected["samples"])
    furnace["recipeGroup"] = "group_furnance_liquid"
    blocked = run(line)
    assert any(l["blocked"] and l["items"][0] == ore for l in blocked["lines"]), blocked["lines"]
    assert blocked["samples"][-1]["blockedLines"]
    assert ingot not in blocked["samples"][-1]["produced"]
    print("PASS adaptive recipe, real belt packets, slot limit and liquid-mode backpressure")

    line.update(devices=[furnace], routes=[])
    furnace.update(inputStock={"item_liquid_water": 1, "item_copper_ore": 1})
    mixed = run(line)["samples"][-1]["produced"]
    assert mixed == {"item_copper_nugget": 1, "item_liquid_sewage": 1}, mixed
    furnace.update(recipeGroup="group_furnance_normal", inputStock={ore: 1})
    changes = [dict(atMs=t, device="furnace", powered=on) for t, on in [(500, False), (2500, True)]]
    samples = run(line, 4, changes)["samples"]
    assert all(s["statuses"]["furnace"] == "PausedPower" and
               s["progressMs"]["furnace"] == {"furnance_iron_nugget_1": 500} for s in samples[1:5])
    assert samples[-1]["deviceOutputs"]["furnace"] == {ingot: 1}
    assert samples[-1]["produced"] == {ingot: 1}
    furnace.update(inputStock={}, outputStock={ingot: 3})
    assert run(line)["devices"][0]["outputs"] == {ingot: 3}
    furnace.update(outputStock={})
    assert not run(line)["devices"][0]["outputs"]
    print("PASS mixed outputs, paused batch, removal and clear")

    dam = next(b["layout"] for b in call("GetWorkspaceDefaultsMessage", {})["workspace"]["bases"]
               if b["id"] == "wuling-old-dam")
    pump = next(d for d in dam["devices"] if d["id"] == "dam-gas-w")
    vent = next(n for n in dam["resourceNodes"] if n["id"] == "dam-vent-w")
    dam.update(devices=[pump], routes=[], resourceNodes=[vent])
    pump.update(portItems={"o0": "item_gas_xiranite"}, supplyRatePerMin=17)
    vent.update(itemId="item_gas_inert")
    assert run(dam, 60)["samples"][-1]["produced"] == {"item_gas_inert": 17}
    dam.update(resourceNodes=[])
    assert not run(dam)["samples"][-1]["produced"]
    pump.update(at={"x": 14, "y": -2})
    assert check(dam)["verdict"] == "Rejected"
    print("PASS map determines gas, 17/min override, no vent, AIC overlap")

    layout = json.loads((ROOT / "godot/data/sample-wuling.json").read_text(encoding="utf8"))
    source, segment, port = [next(d for d in layout["devices"] if d["definition"] == name)
                             for name in ("log_hongs_bus_source", "log_hongs_bus", "unloader_1")]
    layout.update(devices=[source, segment, port], routes=[])
    source["at"]["y"] = 3
    port["at"]["x"] = 15
    diag = check(layout)
    assert diag["verdict"] == "Accepted", diag
    source["at"]["y"] = 4
    assert "BUS-01" in {e["rule"] for e in check(layout)["issues"]}
    print("PASS single-edge bus and port, corner rejected")


if __name__ == "__main__":
    main()
