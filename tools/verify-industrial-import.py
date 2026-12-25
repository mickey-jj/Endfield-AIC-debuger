"""Run the existing Scala import message without a Node simulation process."""
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent.parent
JAVA = os.environ.get("AIC_BRIDGE_JAVA", "java")
CLASSPATH = os.environ.get(
    "AIC_DENSE_SCALA_CP", os.pathsep.join(("runtime/aic-debugger.jar", "runtime/lib/*"))
)


def call(blueprint):
    with TemporaryDirectory(prefix="aic-industrial-import-") as directory:
        request, response = (Path(directory, part) for part in ("request.json", "response.json"))
        request.write_text(json.dumps({"revision": 42, "blueprint": blueprint}), encoding="utf8")
        subprocess.run(
            [JAVA, "-cp", CLASSPATH, "services.system.api.LocalMain",
             "NormalizeIndustrialBlueprintMessage", str(request), str(response)],
            cwd=ROOT, check=True, timeout=30
        )
        return json.loads(response.read_text(encoding="utf8"))


def main():
    blueprint = json.loads((ROOT / "godot/industrial/blueprints/getting-started-tutorial.json").read_text(encoding="utf8"))
    first = blueprint["entityOrder"][0]
    blueprint["schemaVersion"] = 6
    blueprint["unknownMetadata"] = {"retained": True}
    blueprint["entityOrder"].append("obsolete-id")
    blueprint["entities"][first]["gridPoint"] = blueprint["entities"][first].pop("position")
    del blueprint["entities"][first]["id"]
    projection = next(e for e in blueprint["entities"].values() if e["definitionId"] == "log_hongs_bus_source")
    projection["definitionId"] = "magic_spawner_2"
    projection["config"]["channelRecipes"] = {
        "custom_periodic_phase": "r_bipolar_magic_spawner_ming", "east": "r_bipolar_magic_spawner_hui"
    }
    result = call(blueprint)
    assert result.get("revision") == 42, result.get("message")
    imported = result["blueprint"]
    assert imported["schemaVersion"] == 7 and imported["unknownMetadata"] == {"retained": True}
    assert "obsolete-id" not in imported["entityOrder"]
    assert imported["entities"][first]["id"] == first and "position" in imported["entities"][first]
    assert imported["entities"][first]["config"]["channelRecipes"] == {
        "east": "r_bipolar_magic_spawner_hui", "south": "r_bipolar_magic_spawner_ming"
    }
    assert "message" in call({**blueprint, "schemaVersion": 5})
    damaged = {**imported, "slotLinks": [dict(link) for link in imported["slotLinks"]]}
    damaged["slotLinks"][0]["target"] = {**damaged["slotLinks"][0]["target"], "baseId": "different-base"}
    assert "baseId" in call(damaged)["message"]
    print("SCALA_BLUEPRINT_FORMAT_PASSED")


if __name__ == "__main__":
    main()
