#!/usr/bin/env python3
"""Stop a deploy that would remove or rewire settings on a live Worker.

Usage: check-live-config.py <wrangler.toml> [--live fixture.json]

Reads Cloudflare with CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID. Read-only.
Prints binding names and types, never the values of variables or secrets.
Any difference, or anything that cannot be read, exits 1.
"""
import argparse
import json
import os
import sys
import tomllib
import urllib.error
import urllib.request

# `wrangler deploy` preserves secrets always, and variables with keep_vars = true.
SECRETS = {"secret_text", "secret_key"}
VARIABLES = {"plain_text", "json"}


def fetch(path):
    account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
    request = urllib.request.Request(
        f"https://api.cloudflare.com/client/v4/accounts/{account}/{path}",
        headers={"Authorization": "Bearer " + os.environ["CLOUDFLARE_API_TOKEN"]},
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response)["result"]
    except urllib.error.HTTPError as error:
        raise SystemExit(f"Cannot read {path.split('?')[0]} (HTTP {error.code}). Check the token's permissions. Nothing was deployed.")
    except urllib.error.URLError as error:
        raise SystemExit(f"Cannot reach Cloudflare: {error.reason}. Nothing was deployed.")


def read_live(config):
    live = {"settings": fetch(f"workers/scripts/{config['name']}/settings")}
    if config.get("exports") or config.get("containers"):
        live["namespaces"] = fetch("workers/durable_objects/namespaces?per_page=1000")
    if config.get("containers"):
        live["applications"] = fetch("containers/applications")
    return live


def declared_bindings(config):
    """Bindings in the config as {name: (type, target)}."""
    found = {}
    for item in config.get("d1_databases", []):
        found[item["binding"]] = ("d1", item["database_id"])
    for item in config.get("services", []):
        found[item["binding"]] = ("service", (item["service"], item.get("entrypoint")))
    for item in config.get("r2_buckets", []):
        found[item["binding"]] = ("r2_bucket", item["bucket_name"])
    if "ai" in config:
        found[config["ai"]["binding"]] = ("ai", None)
    return found


def live_target(binding):
    kind = binding["type"]
    if kind == "d1":
        return binding.get("database_id") or binding.get("id")
    if kind == "service":
        return (binding.get("service"), binding.get("entrypoint"))
    if kind == "r2_bucket":
        return binding.get("bucket_name")
    return None


def compare(config, live):
    problems = []
    settings = live["settings"]
    declared = declared_bindings(config)
    for binding in settings.get("bindings", []):
        name, kind = binding["name"], binding["type"]
        if kind in SECRETS:
            continue
        if kind in VARIABLES:
            if not config.get("keep_vars"):
                problems.append(f"variable {name} would be deleted (keep_vars is not set)")
            elif name in config.get("vars", {}):
                problems.append(f"variable {name} is set live and in the config; keep one source")
            continue
        if name not in declared:
            problems.append(f"binding {name} ({kind}) is live but not in the config, so it would be removed")
        elif declared[name] != (kind, live_target(binding)):
            problems.append(f"binding {name} ({kind}) points somewhere else in the config")

    for key, default in (("compatibility_date", None), ("compatibility_flags", [])):
        have, want = settings.get(key) or default, config.get(key) or default
        if have != want:
            problems.append(f"{key} is {have} live but {want} in the config")
    if (settings.get("observability") or {}).get("enabled") and not config.get("observability", {}).get("enabled"):
        problems.append("observability is enabled live but not in the config")

    problems += compare_durable_objects(config, live)
    return problems


def compare_durable_objects(config, live):
    problems = []
    if "namespaces" not in live:
        return problems
    provisioned = {n["class"]: n for n in live["namespaces"] if n.get("script") == config["name"]}
    exports = {k: v for k, v in config.get("exports", {}).items() if v.get("type") == "durable-object"}
    for name in sorted(provisioned.keys() - exports.keys()):
        problems.append(f"Durable Object {name} exists live but is not in the config")
    for name in sorted(exports.keys() - provisioned.keys()):
        problems.append(f"Durable Object {name} is in the config but does not exist live, so new empty storage would be created")
    for name in sorted(exports.keys() & provisioned.keys()):
        storage = "sqlite" if provisioned[name].get("use_sqlite") else "legacy-kv"
        if exports[name]["storage"] != storage:
            problems.append(f"Durable Object {name} uses {storage} storage live")

    for container in config.get("containers", []):
        cls = container["class_name"]
        if cls not in provisioned:
            continue
        name = container.get("name") or f"{config['name']}-{cls}".lower()
        namespace = provisioned[cls]["id"]
        linked = [a for a in live["applications"] if (a.get("durable_objects") or {}).get("namespace_id") == namespace]
        if not linked:
            problems.append(f"no live Container application is linked to {cls}")
        for app in linked:
            if app.get("name") != name:
                problems.append(f"the Container application for {cls} is named {app.get('name')} live but {name} in the config")
            if app.get("scheduling_policy") != container.get("scheduling_policy", "default"):
                problems.append(f"the Container application for {cls} uses scheduling policy {app.get('scheduling_policy')} live")
    return problems


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("config")
    parser.add_argument("--live", help="read live state from a JSON file instead of Cloudflare")
    args = parser.parse_args()
    with open(args.config, "rb") as handle:
        config = tomllib.load(handle)
    if args.live:
        with open(args.live, encoding="utf-8") as handle:
            live = json.load(handle)
    else:
        live = read_live(config)
    problems = compare(config, live)
    if problems:
        print(f"{config['name']}: the live Worker does not match {os.path.basename(args.config)}:")
        for problem in problems:
            print("- " + problem)
        print("Update the config to match live before deploying. Nothing was deployed.")
        return 1
    print(f"OK: deploying {config['name']} keeps its live bindings and storage.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
