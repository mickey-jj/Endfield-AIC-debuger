"""End-to-end clock, regional warehouse and selection regressions via LocalMain."""
from copy import deepcopy
from time import monotonic
from verify_workspace import call
from verify_rules import make_request, read, DATA

DAY = 86400
ORE = "item_iron_ore"
defaults = call("GetWorkspaceDefaultsMessage", {})
ws = defaults["workspace"]
wuling = ws["bases"][0]["layout"]
template = next(t for t in defaults["templates"] if t["id"] == "valley4_protocol_core")


def trial(op, payload):
    start = monotonic()
    data = call(op + "Message", payload)
    assert "message" not in data, data.get("message")
    print(op, round(monotonic() - start, 2), "s", flush=True)
    return data


def regional(seconds, workspace=ws):
    return trial("SimulateWorkspace", dict(revision=42, workspace=workspace,
                 options=make_request({}, seconds)["options"]))


def times(series, days):
    points = [s["atMs"] for s in series]
    assert len(points) <= 1441 and points == sorted(set(points))
    assert points[0] == 0 and points[-1] == days * DAY * 1000
    assert all(d * DAY * 1000 in points for d in range(days + 1))


def diagnose(layout, rule=None):
    result = trial("DiagnoseBlueprint", dict(revision=1, layout=layout))
    if rule:
        assert result["verdict"] == "Rejected" and rule in [i["rule"] for i in result["issues"]], result
    else:
        assert result["verdict"] == "Accepted", result


tanks = [d for b in ws["bases"] for d in b["layout"]["devices"]
         if d["definition"] in ("liquid_storager_1", "gas_storager_1")]
assert {d["id"] for d in tanks} == {"slag-tank", "waste-tank", "dam-tank"}
assert all(d["bufferCapacity"] == 500 for d in tanks)
day = regional(DAY)
assert day["verdict"] == "Accepted" and day["seconds"] == DAY, day.get("globalIssues")
times(day["warehouseTimeline"], 1)
assert day["finalWarehouse"]["stock"].get(ORE, 0) == 0
assert day["warehouseTimeline"][-1]["stock"] == day["finalWarehouse"]["stock"]
for report in day["bases"]:
    trace = report["trace"]
    times(trace["samples"], 1)
    assert trace["warehouses"]["regional"] == day["finalWarehouse"]
    assert trace["clockMs"] == DAY * 1000 and len(trace["events"]) <= 512
    assert trace["eventsTruncated"] == (trace["eventCount"] > len(trace["events"]))
print("1d shared stock", day["finalWarehouse"]["stock"], "totals", day["warehouseTimeline"][-1]["produced"])

snapshots = {d["id"]: d for report in day["bases"] for d in report["trace"]["devices"]}
assert snapshots["waste-tank"]["outputs"]["item_liquid_sewage"] == 500
assert snapshots["dam-tank"]["outputs"]["item_gas_xiranite"] == 500
assert day["warehouseTimeline"][-1]["produced"]["item_xiranite_poly"] == 552
first_block = next(e for e in day["bottlenecks"] if e["status"] == "OutputBlocked")
assert (first_block["deviceId"], first_block["atMs"], first_block["cause"]) == ("reactor-a", 1108500, "waste-tank")
print("First blocks", [(e["deviceId"], e["atMs"], e["cause"]) for e in day["bottlenecks"] if e["status"] == "OutputBlocked"][:6])

# Check catalog defaults without the template overrides. Special test buffers remain explicit.
for device, item in [("waste-tank", "item_liquid_sewage"), ("dam-tank", "item_gas_xiranite")]:
    tank = deepcopy(next(d for d in tanks if d["id"] == device))
    tank.update(bufferCapacity=None, outputStock={item: 500})
    single = dict(wuling, devices=[tank], routes=[])
    diagnose(single)
    tank["outputStock"][item] = 501
    diagnose(single, "BUFFER-01")
    tank.update(bufferCapacity=2, outputStock={item: 3})
    diagnose(single, "BUFFER-01")

layout = read(DATA / "sample-repaired.json")
# A final power transition after day six must be observed, even if input ran out early.
late = 6 * DAY * 1000 + 500
probe = make_request(layout, 7 * DAY, changes=[dict(device="reactor-a", atMs=late, powered=False, active=None)])
result = trial("SimulateBlueprint", probe)
week = result["trace"]
times(week["samples"], 7)
assert any(e["atMs"] == late and e["status"] == "PausedPower" for e in week["events"]), week["events"][-3:]
assert week["clockMs"] == 7 * DAY * 1000
print("7d late event", late, "samples", len(week["samples"]))
# Hundreds of real transitions exercise retention without relying on a large layout.
changes = [dict(device="reactor-a", atMs=t * 500, powered=t % 2 == 1, active=None)
           for t in range(1200)]
changes.append(dict(device="reactor-a", atMs=DAY * 1000 - 500, powered=False, active=None))
crowded = trial("SimulateBlueprint", make_request(layout, DAY, changes=changes))["trace"]
assert crowded["eventsTruncated"] and crowded["eventCount"] > len(crowded["events"]) == 512
assert crowded["events"][0]["atMs"] == 0
assert crowded["events"][-1]["atMs"] == DAY * 1000 - 500
print("events retained", len(crowded["events"]), "of", crowded["eventCount"])

selection = dict(make_request(wuling, DAY), deviceIds=["unloader-ore", "refinery-a"], routeIds=[])
isolated = trial("SimulateSelection", selection)
assert isolated["trace"], isolated["diagnosis"]
times(isolated["trace"]["samples"], 1)
assert isolated["trace"]["samples"][-1]["produced"].get("item_iron_nugget", 0) > 0
analysis = trial("AnalyseSelection", selection)
assert analysis["deviceCount"] == 2 and len(analysis["boundaryOutputs"]) == 1

long_trial = trial("SimulateBlueprint", make_request(dict(wuling, devices=[], routes=[]), 31 * DAY))
assert long_trial["trace"]["clockMs"] == 31 * DAY * 1000
times(long_trial["trace"]["samples"],31)
for seconds in [0, -1]:
    rejected = regional(seconds)
    assert rejected["verdict"] == "Rejected" and not rejected["warehouseTimeline"]
    assert all(b["trace"] is None for b in rejected["bases"])
    assert "CLOCK-01" in [i["rule"] for i in rejected["globalIssues"]]
    bad = trial("SimulateBlueprint", make_request(layout, seconds))
    assert not bad["trace"] and bad["diagnosis"]["verdict"] == "Rejected"

valley = deepcopy(wuling)
valley.update(region="valley4", width=70, height=70, outerRing=5,
              busSegments=template["defaultBusSegments"], routes=[])
valley["devices"] = [d for d in valley["devices"] if d["id"] in ["core-hub", "unloader-ore"]]
port = next(d for d in valley["devices"] if d["id"] == "unloader-ore")
port["at"]["y"] = 0
diagnose(valley)
diagnose(dict(valley, busSegments=[]), "BUS-02")
diagnose(dict(valley, devices=valley["devices"] + [next(d for d in wuling["devices"] if d["definition"] == "log_hongs_bus")]), "BUS-01")
diagnose(dict(wuling, busSegments=valley["busSegments"]), "BUS-01")
diagnose(dict(wuling, devices=[d for d in wuling["devices"] if d["definition"] != "log_hongs_bus_source"]), "BUS-01")
port["rotation"] = 0
diagnose(valley, "BUS-02")
port["rotation"] = 2
core = dict(ws["bases"][0], id="valley-core", region="valley4", templateId=template["id"], layout=valley)
vws = dict(ws, region="valley4", bases=[core])
assert regional(DAY, vws)["verdict"] == "Accepted"
mixed = regional(DAY, dict(ws, bases=[*ws["bases"], core]))
assert mixed["verdict"] == "Rejected" and not mixed["warehouseTimeline"]
assert any(i["rule"] == "REGION-04" for i in mixed["globalIssues"])
print("DAY_REGION_CHECKS_PASSED")
