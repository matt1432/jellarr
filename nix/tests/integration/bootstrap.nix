{pkgs}:
pkgs.testers.runNixOSTest {
  globalTimeout = 900;

  name = "jellarr-api-key-bootstrap";

  nodes.server = {lib, ...}: {
    imports = [
      ./base.nix
    ];

    services.jellarr = {
      bootstrap.apiKeyFile = lib.mkForce "/run/jellarr-api-key";

      config = {
        base_url = "http://localhost:8096";
        version = 1;
      };
    };
  };

  testScript =
    # py
    ''
      ${builtins.readFile ./bootstrap.py}
      run_bootstrap_test(server)
    '';
}
