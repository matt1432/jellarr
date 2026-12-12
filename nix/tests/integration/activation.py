import json
import time

ACTIVATION = "jellarr-activation.service"


def server_name(server):
    for _ in range(90):
        _, out = server.execute(
            "curl -s 'http://127.0.0.1:8096/System/Configuration' "
            "-H 'Authorization: MediaBrowser Token=\"test-api-key\"'"
        )
        try:
            return json.loads(out)["ServerName"]
        except (ValueError, KeyError):
            time.sleep(2)
    raise Exception("Jellyfin configuration never became readable")


def unit_property(server, unit, prop):
    return server.succeed(f"systemctl show {unit} --property={prop} --value").strip()


def test_runs_at_boot_without_a_timer(server):
    server.wait_until_succeeds(
        f"systemctl show {ACTIVATION} --property=SubState --value | grep -qxE 'exited|failed'",
        timeout=600,
    )

    status = unit_property(server, ACTIVATION, "ExecMainStatus")
    assert status == "0", f"activation run exited with {status}"
    timer = unit_property(server, "jellarr.timer", "LoadState")
    assert timer == "not-found", f"jellarr.timer is {timer}"
    name = server_name(server)
    assert name == "Jelly A", f"expected 'Jelly A', got {name!r}"
    print("✓ runs at boot without a timer")


def switch_to(server, specialisation):
    return server.execute(
        f"/run/booted-system/specialisation/{specialisation}/bin/switch-to-configuration test"
    )[0]


def test_switch_waits_for_the_new_config(server):
    status = switch_to(server, "changed")

    assert status == 0, f"switch exited with {status}"
    name = server_name(server)
    assert name == "Jelly B", f"expected 'Jelly B' right after the switch, got {name!r}"
    print("✓ switch waits for the new config to be applied")


def test_switch_fails_when_jellarr_fails(server):
    status = switch_to(server, "broken")

    assert status != 0, "switch succeeded although jellarr failed"
    print("✓ switch fails when jellarr fails")


def test_switch_after_a_failure_reruns_jellarr(server):
    switch_to(server, "fixed")

    # The recovery run happens after the switch returns
    for _ in range(60):
        name = server_name(server)
        if name == "Jelly C":
            break
        time.sleep(2)
    assert name == "Jelly C", f"expected 'Jelly C' after recovering, got {name!r}"
    print("✓ switch after a failure re-runs jellarr")


def run_activation_test(server):
    server.start()

    test_runs_at_boot_without_a_timer(server)
    test_switch_waits_for_the_new_config(server)
    test_switch_fails_when_jellarr_fails(server)
    test_switch_after_a_failure_reruns_jellarr(server)
