{pkgs}:
pkgs.testers.runNixOSTest {
  globalTimeout = 1200;

  name = "jellarr-run-on-activation";

  nodes.server = {lib, ...}: {
    imports = [
      ./base.nix
    ];

    services.jellarr = {
      config = {
        base_url = "http://localhost:8096";
        system.serverName = "Jelly A";
        version = 1;
      };
      runOnActivation = true;
      schedule = null;
    };

    specialisation.changed.configuration = {
      services.jellarr.config.system.serverName = lib.mkForce "Jelly B";
    };

    specialisation.broken.configuration = {
      environment.etc."jellarr-env-broken".text = "JELLARR_API_KEY=wrong-api-key";
      services.jellarr.environmentFile = lib.mkForce "/etc/jellarr-env-broken";
    };

    specialisation.fixed.configuration = {
      services.jellarr.config.system.serverName = lib.mkForce "Jelly C";
    };
  };

  testScript =
    # py
    ''
      ${builtins.readFile ./activation.py}
      run_activation_test(server)
    '';
}
