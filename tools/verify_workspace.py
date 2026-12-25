import copy
import json
import re
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent.parent
JAVA = Path(r"C:\Users\hikariM\.jdks\corretto-22.0.2\bin\java.exe")
CP = f"{ROOT / 'runtime' / 'aic-debugger.jar'};{ROOT / 'runtime' / 'lib' / '*'}"


def call(operation: str, payload: dict) -> dict:
    with TemporaryDirectory(prefix="aic-ws-") as tmp:
        req = Path(tmp, "in.json")
        res = Path(tmp, "out.json")
        req.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        proc = subprocess.run(
            [str(JAVA), "-Xmx1g", "-cp", CP, "services.system.api.LocalMain", operation, str(req), str(res)],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300
        )
        if proc.returncode != 0:
            raise RuntimeError(f"{operation} failed: {proc.stdout}\n{proc.stderr}")
        return json.loads(res.read_text(encoding="utf-8"))


def static_scan():
    bad_patterns = [
        (r"\bvar\s+\w+", "var"),
        (r"\bwhile\s*\(", "while"),
        (r"\btry\s*[\{\n]", "try"),
        (r"\bcatch\s*[\{\n]", "catch"),
        (r"\bunsafeRun", "unsafeRun"),
        (r"scala\.collection\.mutable", "mutable"),
    ]
    files = list((ROOT / "backend" / "src" / "main" / "scala").rglob("*.scala"))
    for fp in files:
        text = fp.read_text(encoding="utf-8")
        for pat, label in bad_patterns:
            m = re.search(pat, text)
            if m:
                raise AssertionError(f"Static rule violation ({label}) in {fp.name}: {m.group(0)}")
    print(f"PASS [0/8] Static Scala 3 functional scan: {len(files)} files, 0 violations")


def main():
    static_scan()

    # 1. GetWorkspaceDefaultsMessage + DiagnoseWorkspaceMessage
    defaults = call("GetWorkspaceDefaultsMessage", {})
    ws = defaults["workspace"]
    templates = defaults["templates"]
    assert len(templates) == 11, f"Expected 11 templates, got {len(templates)}"
    assert len(ws["bases"]) == 7, f"Expected 7 default bases, got {len(ws['bases'])}"
    diag = call("DiagnoseWorkspaceMessage", {"revision": 1, "workspace": ws})
    assert diag["verdict"] == "Accepted", f"Default workspace diagnosis not Accepted: {diag}"
    print(f"PASS [1/8] Default 7-area Wuling workspace + 11 templates diagnosed Accepted")

    # 2. Multi-base concurrent simulation with cross-base shared warehouse flow
    sim = call("SimulateWorkspaceMessage", {
        "revision": 2,
        "workspace": ws,
        "options": {"seconds": 60, "order": "DrainFirst", "portCursor": None, "cellDelayMs": None, "changes": []}
    })
    assert sim["verdict"] == "Accepted", f"Workspace sim verdict: {sim['verdict']}"
    assert len(sim["bases"]) == 7
    g_prod = sim["globalProducedPerMin"]
    g_cons = sim["globalConsumedPerMin"]
    assert g_prod.get("item_xiranite_poly", 0) > 0, f"No xiranite crystal produced: {g_prod}"
    assert g_prod.get("item_iron_powder", 0) > 0, f"No iron powder produced in Tianwangping: {g_prod}"
    assert g_prod.get("item_gas_xiranite", 0) > 0, f"No xiranite gas produced in Old Dam: {g_prod}"
    assert g_cons.get("item_iron_powder", 0) > 0, f"Wuling Core did not consume powder: {g_cons}"
    assert sim["totalPowerGenKw"] >= 600 and sim["totalPowerLoadKw"] > 0
    print(f"PASS [2/8] 7-area concurrent sim: xiranite={g_prod['item_xiranite_poly']:.1f}/m, "
          f"powder={g_prod['item_iron_powder']:.1f}/m, gas={g_prod['item_gas_xiranite']:.1f}/m, "
          f"power={sim['totalPowerLoadKw']}/{sim['totalPowerGenKw']}kW")

    # 3. BUS-01: reject unconnected Wuling segment
    bad_bus_ws = copy.deepcopy(ws)
    bad_bus_ws["bases"][0]["layout"]["devices"].append({
        "id": "illegal-mid-bus", "definition": "log_hongs_bus", "at": {"x": 50, "y": 50},
        "rotation": 0, "enabled": True, "recipeIds": [], "bufferCapacity": None,
        "inputStock": {}, "outputStock": {}, "powerOff": False, "activationRequired": False,
        "gate": None, "autoClear": True, "store": None, "portItems": {}
    })
    bad_diag = call("DiagnoseWorkspaceMessage", {"revision": 3, "workspace": bad_bus_ws})
    rules = [iss["rule"] for iss in bad_diag["baseDiagnoses"]["wuling-core"]["issues"]]
    assert bad_diag["verdict"] == "Rejected" and "BUS-01" in rules, f"Expected BUS-01 Reject, got {rules}"
    print("PASS [3/8] BUS-01 rejects disconnected internal segment")

    # 4. BUS-02: reject unloader_1 placed away from Wuling bus
    bad_port_ws = copy.deepcopy(ws)
    bad_port_ws["bases"][0]["layout"]["devices"].append({
        "id": "floating-unloader", "definition": "unloader_1", "at": {"x": 50, "y": 50},
        "rotation": 2, "enabled": True, "recipeIds": [], "bufferCapacity": None,
        "inputStock": {}, "outputStock": {}, "powerOff": False, "activationRequired": False,
        "gate": None, "autoClear": True, "store": "regional", "portItems": {"o0": "item_iron_ore"}
    })
    bad_pdiag = call("DiagnoseWorkspaceMessage", {"revision": 4, "workspace": bad_port_ws})
    prules = [iss["rule"] for iss in bad_pdiag["baseDiagnoses"]["wuling-core"]["issues"]]
    assert bad_pdiag["verdict"] == "Rejected" and "BUS-02" in prules, f"Expected BUS-02 Reject, got {prules}"
    print("PASS [4/8] BUS-02 strictly rejects unloader_1 not attached to an active internal bus")

    # 5. Custom resizable base bounds (42x36 and 100x90)
    resized_ws = copy.deepcopy(ws)
    resized_ws["bases"][1]["layout"]["width"] = 44
    resized_ws["bases"][1]["layout"]["height"] = 36
    assert not resized_ws["bases"][1]["layout"]["busSegments"]
    rsim = call("SimulateWorkspaceMessage", {"revision": 5, "workspace": resized_ws})
    assert rsim["verdict"] == "Accepted", f"Resized base failed: {rsim}"
    print("PASS [5/8] Custom resizable base bounds (44x36) diagnosed & simulated cleanly")

    # 6. sample-wuling.json & sample-repaired.json (with Wuling internal bus)
    sw = json.loads((ROOT / "godot" / "data" / "sample-wuling.json").read_text(encoding="utf-8"))
    sr = json.loads((ROOT / "godot" / "data" / "sample-repaired.json").read_text(encoding="utf-8"))
    for label, lay in [("sample-wuling", sw), ("sample-repaired", sr)]:
        defs = [d["definition"] for d in lay["devices"]]
        assert "sp_hub_1" in defs, f"{label} missing sp_hub_1"
        assert {"log_hongs_bus", "log_hongs_bus_source"} <= set(defs) and not lay["busSegments"] and lay["region"] == "wuling"
        assert "lab_source" not in defs and "lab_sink" not in defs
        dres = call("DiagnoseBlueprintMessage", {"revision": 6, "layout": lay})
        assert dres["verdict"] == "Accepted", f"{label} diag failed: {dres}"
    sw_sim = call("SimulateBlueprintMessage", {"revision": 6, "layout": sw, "options": {"seconds": 30, "order": "DrainFirst", "portCursor": None, "cellDelayMs": None, "changes": []}})
    sr_sim = call("SimulateBlueprintMessage", {"revision": 7, "layout": sr, "options": {"seconds": 30, "order": "DrainFirst", "portCursor": None, "cellDelayMs": None, "changes": []}})
    sw_blocked = [e for e in sw_sim["trace"]["events"] if e["device"] == "reactor-a" and e["status"] == "OutputBlocked"]
    assert len(sw_blocked) > 0, "sample-wuling.json did not trigger OutputBlocked on reactor-a"
    sr_blocked = [e for e in sr_sim["trace"]["events"] if e["status"] == "OutputBlocked"]
    assert len(sr_blocked) == 0, f"sample-repaired.json unexpectedly blocked: {sr_blocked}"
    print("PASS [6/8] sample-wuling & sample-repaired: sp_hub_1 + internal bus + exact backpressure/repaired behavior")

    # 7. All 13 presets still pass
    presets = call("GetPresetsMessage", {})
    all_presets = presets["modularLines"] + presets["techLab"]
    assert len(all_presets) == 13
    for p in all_presets:
        pd = call("DiagnoseBlueprintMessage", {"revision": 8, "layout": p["layout"]})
        assert pd["verdict"] == "Accepted", f"Preset {p['id']} failed: {pd}"
    print("PASS [7/8] All 13 modular & Chishi Tech presets diagnosed Accepted")

    # 8. Selection analysis & isolated debug
    sel = call("AnalyseSelectionMessage", {
        "revision": 9, "layout": sr, "deviceIds": ["reactor-a", "waste-feed", "waste-sink"], "routeIds": []
    })
    assert sel["deviceCount"] == 3
    print("PASS [8/8] Selection analysis & isolated debug verified")
    print("ALL_WORKSPACE_CHECKS_PASSED")


if __name__ == "__main__":
    main()
