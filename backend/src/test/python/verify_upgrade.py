"""Verify the release JAR through the same local and HTTP APIs used by clients."""

import argparse
from contextlib import contextmanager
from copy import deepcopy
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[4]
ORE = "item_iron_ore"
INGOT = "item_iron_nugget"
POWDER = "item_iron_powder"
CRYSTAL = "item_xiranite_poly"
XIRANITE = "item_liquid_xiranite"
SEWAGE = "item_liquid_sewage"
WATER = "item_liquid_water"
GAS = "item_gas_xiranite"


@contextmanager
def local_messages(java, classpath):
    with tempfile.TemporaryDirectory(prefix="aic-upgrade-") as directory:
        request = Path(directory, "input.json")
        response = Path(directory, "output.json")

        def call(operation, body):
            request.write_text(json.dumps(body), encoding="utf-8")
            response.unlink(missing_ok=True)
            subprocess.run(
                [java, "-cp", classpath, "services.system.api.LocalMain",
                 f"{operation}Message", str(request), str(response)],
                cwd=ROOT, check=True, timeout=25,
            )
            result = json.loads(response.read_text(encoding="utf-8"))
            assert "message" not in result, (operation, result)
            return result

        yield call


def simulate(call, preset, **options):
    result = call("SimulateBlueprint", {
        "revision": 17, "layout": preset["layout"],
        "options": dict(preset["options"], **options),
    })
    assert result["trace"] is not None, (preset["id"], result["diagnosis"])
    return result["trace"]


def inventories(trace):
    return {device["id"]: device["inputs"] for device in trace["devices"]}


def last_minute(trace, metric, item):
    samples = trace["samples"]
    return samples[-1][metric].get(item, 0) - samples[-61][metric].get(item, 0)


def verify_presets(call):
    catalog = call("GetCatalog", {})
    data = call("GetPresets", {})
    assert len(data["modularLines"]) == 6 and len(data["techLab"]) == 7
    presets = {entry["id"]: entry for entry in data["modularLines"] + data["techLab"]}
    facilities = {entry["id"] for entry in catalog["facilities"]}
    recipes = {entry["id"] for entry in catalog["recipes"]}
    traces = {}
    for identifier, preset in presets.items():
        layout = preset["layout"]
        assert layout["ruleVersion"] == catalog["version"] == "1.7.2@12286495-6"
        for device in layout["devices"]:
            assert device["definition"] in facilities and set(device["recipeIds"]) <= recipes
        for field in ("title", "subtitle", "footprintText", "rateText", "tags",
                      "principle", "howItWorks", "whatToObserve", "useCases", "risks"):
            assert preset[field], (identifier, field)
        diagnosis = call("DiagnoseBlueprint", {"revision": 17, "layout": layout})
        assert diagnosis["verdict"] == "Accepted" and not diagnosis["blockers"], (identifier, diagnosis)
        traces[identifier] = simulate(call, preset)

    assert last_minute(traces["mod-compact-furnace"], "delivered", INGOT) == 30
    assert last_minute(traces["mod-grinder-chain"], "delivered", POWDER) == 30
    wuling = traces["mod-wuling-crystal"]
    assert last_minute(wuling, "delivered", CRYSTAL) == last_minute(wuling, "delivered", SEWAGE) == 30
    assert not [event for event in wuling["events"] if event["status"] == "OutputBlocked"]
    expanded = traces["mod-expanded-pool"]
    assert last_minute(expanded, "delivered", CRYSTAL) == last_minute(expanded, "delivered", XIRANITE) == 30
    gas = traces["mod-gas-manifold"]
    assert last_minute(gas, "produced", GAS) == 40 and last_minute(gas, "delivered", GAS) == 30
    dual = traces["mod-splitter-balance"]
    assert last_minute(dual, "delivered", INGOT) == 60
    assert inventories(dual)["left-sink"] == inventories(dual)["right-sink"]

    overflow = inventories(traces["tech-overflow-valve"])
    assert overflow["primary-storage"] == {ORE: 3} and overflow["reserve-storage"][ORE] > 3
    early = inventories(simulate(call, presets["tech-overflow-valve"], seconds=10))
    assert early["primary-storage"] == {ORE: 3} and not early["reserve-storage"]
    blackout = traces["tech-blackout-pulse"]
    assert simulate(call, presets["tech-blackout-pulse"], changes=[]) == blackout
    assert simulate(call, presets["tech-pwm-divider"], portCursor=None) == traces["tech-pwm-divider"]
    assert any(event["atMs"] == 5000 and event["status"] == "PausedPower" for event in blackout["events"])
    first_ingot = next(sample for sample in blackout["samples"] if sample["produced"].get(INGOT))
    assert first_ingot["atMs"] == 10000
    assert next(sample for sample in blackout["samples"] if sample["atMs"] == 9000)["consumed"] == {ORE: 1}
    divider = inventories(traces["tech-pwm-divider"])
    sequence = [divider[name][ORE] for name in ("shunt-1", "shunt-2", "shunt-3", "eighth-output")]
    assert 43 <= sequence[0] <= 45 and 21 <= sequence[1] <= 23 and sequence[2:] == [11, 11]
    assert any(event["device"] == "pulse-load" and event["atMs"] == 13000 and event["status"] == "PausedPower"
               for event in traces["tech-pwm-divider"]["events"])
    assert divider["pulse-load-output"][INGOT] >= 10
    mixed = inventories(traces["tech-single-line-mux"])
    assert set(mixed["crystal-output"]) == {CRYSTAL} and set(mixed["iron-output"]) == {POWDER}
    pixel = inventories(traces["tech-pipe-pixel-art"])
    assert set(pixel["a-uprights-output"]) == {WATER} and set(pixel["a-crossbar-output"]) == {SEWAGE}
    assert set(pixel["i-output"]) == {ORE} and set(pixel["c-output"]) == {POWDER}
    accounting = traces["tech-fake-accounting"]["samples"][-1]
    assert accounting["produced"][INGOT] > 20 and accounting["produced"][POWDER] > 20 and not accounting["delivered"]
    anti = traces["tech-anti-implosion"]
    assert any(event["device"] == "unprotected-pool" and event["status"] == "OutputBlocked"
               for event in anti["events"])
    assert not any(event["device"] == "protected-pool" and event["status"] == "OutputBlocked"
                   for event in anti["events"])
    stock = inventories(anti)
    assert stock["protected-crystal-sink"][CRYSTAL] > 5 * stock["unprotected-crystal-sink"][CRYSTAL]
    print("PASS 13 presets accepted, with throughput, timing, separation and relief checks")
    return presets


def verify_sources(call, presets):
    preset = deepcopy(presets["mod-gas-manifold"])
    layout = preset["layout"]
    gas_nodes = layout["resourceNodes"]
    for node in gas_nodes:
        node.pop("ratePerMin")
    baseline = simulate(call, preset, seconds=60)
    for sample in baseline["samples"]:
        assert sample["produced"].get(GAS, 0) == 2 * (sample["atMs"] * 20 // 60000)
    west, east = layout["devices"][:2]
    west["supplyRatePerMin"] = 37
    east["enabled"] = False
    override = simulate(call, preset, seconds=60)
    for sample in override["samples"]:
        assert sample["produced"].get(GAS, 0) == sample["atMs"] * 37 // 60000
    west["supplyRatePerMin"] = 0
    assert not simulate(call, preset, seconds=30)["samples"][-1]["delivered"]
    west.pop("supplyRatePerMin")
    gas_nodes[0]["at"] = {"x": 0, "y": 0}
    wrong_position = call("DiagnoseBlueprint", {"revision": 18, "layout": layout})
    assert wrong_position["verdict"] == "Pending"
    assert any(issue["rule"] == "CAPABILITY" and issue["element"] == west["id"] for issue in wrong_position["issues"])

    for kind, material, facility, rate, rotation in (
        ("OreVein", ORE, "miner_1", 30, 0),
        ("WaterSource", WATER, "pump_1", 60, 0),
    ):
        feed = deepcopy(presets["mod-compact-furnace"]["layout"]["devices"][0])
        feed.update(id="extractor", definition=facility, at={"x": 0, "y": 0}, rotation=rotation, portItems={})
        feed.pop("supplyRatePerMin")
        preset = deepcopy(presets["mod-compact-furnace"])
        preset["layout"].update(width=3, height=3, devices=[feed], routes=[], resourceNodes=[
            {"id": "point", "kind": kind, "itemId": material, "at": {"x": 1, "y": 1}, "label": kind},
        ])
        assert simulate(call, preset, seconds=60)["samples"][-1]["produced"] == {material: rate}

    warehouse = deepcopy(presets["mod-compact-furnace"])
    feed = warehouse["layout"]["devices"][0]
    feed.update(definition="unloader_1", store="ore", supplyRatePerMin=17)
    warehouse["layout"]["warehouses"] = {"ore": {"capacityByItem": 100, "stock": {ORE: 100}}}
    ran = simulate(call, warehouse, seconds=60)
    assert ran["warehouses"]["ore"]["stock"] == {ORE: 83}
    print("PASS gas, water and ore points, exact 37/min override, zero rate and 17/min unloader")


def verify_selection_and_draft(call, presets):
    preset = presets["mod-compact-furnace"]
    request = {"revision": 28, "layout": deepcopy(preset["layout"]), "deviceIds": ["furnace"], "routeIds": []}
    outside = deepcopy(request["layout"]["devices"][0])
    outside.update(id="outside", at={"x": -100, "y": 100})
    request["layout"]["devices"].append(outside)
    analysis = call("AnalyseSelection", request)
    assert analysis["revision"] == 28 and analysis["deviceCount"] == 1 and analysis["routeCount"] == 2
    assert (analysis["boundingWidth"], analysis["boundingHeight"], analysis["boundingArea"]) == (3, 3, 9)
    assert analysis["occupiedCells"] == 9 and analysis["compactnessRatio"] == 1 and analysis["totalPowerKw"] == 5
    assert analysis["boundaryInputs"] == ["wire-ore-feed-o0"] and analysis["boundaryOutputs"] == ["wire-furnace-o1"]
    assert analysis["netInputsPerMin"] == {ORE: 30} and analysis["netOutputsPerMin"] == {INGOT: 30}
    assert not analysis["issues"]
    isolated = call("SimulateSelection", request)
    assert isolated == call("SimulateSelection", request)
    assert isolated["trace"]["samples"][-1]["delivered"][INGOT] > 20
    assert "outside" not in inventories(isolated["trace"]) and "ore-feed" not in inventories(isolated["trace"])

    mux = {"revision": 29, "layout": presets["tech-single-line-mux"]["layout"],
           "deviceIds": ["demultiplexer"], "routeIds": [],
           "options": dict(presets["tech-single-line-mux"]["options"], portCursor=None)}
    mux["layout"] = dict(mux["layout"], runScenario=None)
    mixed = call("SimulateSelection", mux)
    catchers = {identifier: stock for identifier, stock in inventories(mixed["trace"]).items()
                if identifier.startswith("selection-out-")}
    assert set(catchers["selection-out-wire-demultiplexer-o2"]) == {CRYSTAL}
    assert set(catchers["selection-out-wire-demultiplexer-o0"]) == {POWDER}
    routed = call("SimulateSelection", dict(request, deviceIds=[], routeIds=["wire-ore-feed-o0"]))
    assert routed["trace"]["samples"][-1]["delivered"][ORE] > 20
    missing = call("SimulateSelection", dict(request, deviceIds=["deleted"]))
    assert missing["trace"] is None and missing["diagnosis"]["verdict"] == "Rejected"

    draft = request["layout"]
    overlapping = deepcopy(draft["devices"][1])
    overlapping.update(id="overlap")
    another = deepcopy(outside)
    another.update(id="second-outside", at={"x": -200, "y": 100})
    draft["devices"].extend([overlapping, another])
    draft["resourceNodes"] = [{"id": "bad-node", "kind": "Unknown", "itemId": ORE,
                               "at": {"x": 0, "y": 0}, "label": "bad"}]
    diagnosed = call("DiagnoseBlueprint", {"revision": 30, "layout": draft, "allowDraft": True})
    assert diagnosed["verdict"] == "Rejected"
    assert {"furnace", "overlap", "outside", "second-outside", "bad-node"} <= {
        issue["element"] for issue in diagnosed["blockers"]}
    assert all(issue in diagnosed["issues"] for issue in diagnosed["blockers"])
    print("PASS draft issue enumeration and deterministic device, mixed-stream and route-only selections")


def verify_http(java, classpath, presets):
    with socket.socket() as server:
        server.bind(("127.0.0.1", 0))
        port = server.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    with subprocess.Popen(
        [java, "-cp", classpath, "services.system.api.Main"], cwd=ROOT,
        env=dict(os.environ, AIC_PORT=str(port)), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    ) as process:
        try:
            deadline = time.monotonic() + 12
            while time.monotonic() < deadline and process.poll() is None:
                try:
                    with urlopen(f"{base}/health", timeout=1) as response:
                        assert response.read().decode() == "1.7.2@12286495-6"
                    break
                except URLError:
                    time.sleep(0.1)
            else:
                raise AssertionError(f"HTTP server did not start (exit={process.poll()})")

            def post(route, body):
                request = Request(f"{base}/api/{route}", json.dumps(body).encode(),
                                  {"Content-Type": "application/json"})
                with urlopen(request, timeout=10) as response:
                    return json.load(response)

            request = {"revision": 31, "deviceIds": ["furnace"], "routeIds": [],
                       "layout": presets["mod-compact-furnace"]["layout"]}
            assert len(post("getpresets", {})["modularLines"]) == 6
            assert post("analyseselection", request)["revision"] == 31
            assert post("simulateselection", request)["trace"] is not None
            print("PASS all three new HTTP POST routes")
        finally:
            process.terminate()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--java", default="java")
    parser.add_argument("--classpath", default=os.pathsep.join(["runtime/aic-debugger.jar", "runtime/lib/*"]))
    parser.add_argument("--http", action="store_true")
    args = parser.parse_args()
    with local_messages(args.java, args.classpath) as call:
        presets = verify_presets(call)
        verify_sources(call, presets)
        verify_selection_and_draft(call, presets)
    if args.http:
        verify_http(args.java, args.classpath, presets)
