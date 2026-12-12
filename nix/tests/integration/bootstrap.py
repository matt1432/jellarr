import time

KEY_FILE = "/run/jellarr-api-key"
BOOTSTRAP = "jellarr-api-key-bootstrap.service"


def set_key(server, key):
    server.succeed(f"printf '%s' '{key}' > {KEY_FILE}")


def api_status(server, key):
    # Jellyfin answers 503 on authenticated endpoints until startup completes
    for _ in range(90):
        _, out = server.execute(
            "curl -s -o /dev/null -w '%{http_code}' "
            "'http://127.0.0.1:8096/System/Configuration' "
            f"-H 'Authorization: MediaBrowser Token=\"{key}\"'"
        )
        status = out.strip()
        if status not in ("000", "503"):
            return status
        time.sleep(2)
    raise Exception(f"Jellyfin still not ready, last status {status}")


def wait_for_jellyfin(server):
    server.wait_for_unit("jellyfin.service")
    server.wait_for_open_port(8096)


def unit_property(server, unit, prop):
    return server.succeed(f"systemctl show {unit} --property={prop} --value").strip()


def test_bootstrap_does_not_run_at_boot(server):
    server.wait_for_unit("multi-user.target")
    wait_for_jellyfin(server)

    started = unit_property(server, BOOTSTRAP, "ExecMainStartTimestampMonotonic")
    assert started == "0", f"bootstrap started at {started}"
    status = api_status(server, "test-api-key")
    assert status == "401", f"expected 401, got {status}"
    print("✓ bootstrap did not run at boot")


def test_jellarr_runs_bootstrap_first(server):
    server.execute("systemctl start jellarr.service")
    wait_for_jellyfin(server)

    status = api_status(server, "test-api-key")
    assert status == "200", f"expected 200, got {status}"
    print("✓ starting jellarr runs the bootstrap first")


def test_bootstrap_with_key_present_keeps_jellyfin_running(server):
    before = unit_property(server, "jellyfin.service", "InvocationID")
    server.succeed(f"systemctl start {BOOTSTRAP}")
    after = unit_property(server, "jellyfin.service", "InvocationID")

    assert before == after, "Jellyfin was restarted"
    assert api_status(server, "test-api-key") == "200"
    print("✓ bootstrap with the key present keeps Jellyfin running")


def test_bootstrap_with_rotated_key_replaces_old_key(server):
    set_key(server, "rotated-api-key")
    server.succeed(f"systemctl start {BOOTSTRAP}")
    wait_for_jellyfin(server)

    new_status = api_status(server, "rotated-api-key")
    old_status = api_status(server, "test-api-key")
    assert new_status == "200", f"rotated key: expected 200, got {new_status}"
    assert old_status == "401", f"old key: expected 401, got {old_status}"
    print("✓ bootstrap with a rotated key replaces the old key")


def test_next_jellarr_run_restores_revoked_key(server):
    server.succeed(
        "curl -sf -X DELETE 'http://127.0.0.1:8096/Auth/Keys/rotated-api-key' "
        "-H 'Authorization: MediaBrowser Token=\"rotated-api-key\"'"
    )
    revoked = api_status(server, "rotated-api-key")
    assert revoked == "401", f"revoked key: expected 401, got {revoked}"

    server.execute("systemctl start jellarr.service")
    wait_for_jellyfin(server)

    status = api_status(server, "rotated-api-key")
    assert status == "200", f"expected 200, got {status}"
    print("✓ next jellarr run restores a revoked key")


def run_bootstrap_test(server):
    server.start()
    set_key(server, "test-api-key")

    test_bootstrap_does_not_run_at_boot(server)
    test_jellarr_runs_bootstrap_first(server)
    test_bootstrap_with_key_present_keeps_jellyfin_running(server)
    test_bootstrap_with_rotated_key_replaces_old_key(server)
    test_next_jellarr_run_restores_revoked_key(server)
