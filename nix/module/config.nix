{
  config,
  lib,
  pkgs,
  ...
}: let
  cfg = config.services.jellarr;
  bootstrapCfg = cfg.bootstrap;
  bootstrapEnabled = cfg.enable && bootstrapCfg.enable;
  bootstrapUnits = lib.optional bootstrapEnabled "jellarr-api-key-bootstrap.service";

  types = import ./types {inherit lib;};
  processedConfig = types.root.mkConfig cfg.config;

  pkg = pkgs.callPackage ../package.nix {};

  serviceBase = {
    after =
      [
        "network-online.target"
        "systemd-tmpfiles-setup.service"
      ]
      ++ bootstrapUnits;
    requires = bootstrapUnits;
    preStart = let
      configFile = pkgs.writeText "jellarr-config.yml" (pkgs.lib.generators.toYAML {} processedConfig);
    in
      # sh
      ''
        install -D -m 0644 ${configFile} ${cfg.dataDir}/config/config.yml
        chown ${cfg.user}:${cfg.group} ${cfg.dataDir}/config/config.yml

        # Jellyfin answers public endpoints from a temporary server during
        # migrations and authenticated ones with 503 until startup completes.
        # A rejected key is left for jellarr itself to report.
        for i in $(seq 1 120); do
          status=$(${pkgs.curl}/bin/curl -s --max-time 5 -o /dev/null -w '%{http_code}' \
            -H "Authorization: MediaBrowser Token=\"''${JELLARR_API_KEY:-}\"" \
            ${processedConfig.base_url}/System/Configuration || true)
          case "$status" in
            200 | 401 | 403) exit 0 ;;
          esac
          sleep 1
        done

        echo "Jellyfin not running or not ready at ${processedConfig.base_url}"

        exit 1
      '';
    serviceConfig = {
      EnvironmentFile = lib.optional (cfg.environmentFile != null) cfg.environmentFile;
      ExecStart = lib.getExe pkg;
      Group = cfg.group;
      Type = "oneshot";
      User = cfg.user;
      WorkingDirectory = cfg.dataDir;
    };
    wants = ["network-online.target"];
  };
in {
  config = lib.mkMerge [
    (lib.mkIf cfg.enable {
      systemd = {
        services.jellarr = serviceBase // {description = "Run jellarr (packaged) once";};

        services.jellarr-activation = lib.mkIf cfg.runOnActivation (lib.recursiveUpdate serviceBase {
          description = "Run jellarr at boot and when its configuration changes";
          serviceConfig = {
            RemainAfterExit = true;
            TimeoutStartSec = "15min";
          };
        });

        timers.jellarr = lib.mkIf (cfg.schedule != null) {
          description = "Schedule jellarr run";
          partOf = ["jellarr.service"];
          timerConfig = {
            OnCalendar = cfg.schedule;
            Persistent = true;
            RandomizedDelaySec = "5m";
          };
          wantedBy = ["timers.target"];
        };

        timers.jellarr-activation = lib.mkIf cfg.runOnActivation {
          description = "Run jellarr at boot without delaying it";
          # Switches skip a failed service, but restarting this timer fires it
          # again, since OnActiveSec counts from each activation of the timer
          restartTriggers = [config.systemd.units."jellarr-activation.service".unit];
          timerConfig.OnActiveSec = "0";
          wantedBy = ["timers.target"];
        };

        tmpfiles.rules = [
          "d ${cfg.dataDir} 0755 ${cfg.user} ${cfg.group} -"
          "d ${cfg.dataDir}/config 0755 ${cfg.user} ${cfg.group} -"
        ];
      };

      users = {
        groups = lib.mkIf (cfg.group == "jellarr") {
          ${cfg.group} = {};
        };

        users = lib.mkIf (cfg.user == "jellarr") {
          jellarr = {
            description = "jellarr user";
            inherit (cfg) group;
            home = cfg.dataDir;
            isSystemUser = true;
          };
        };
      };
    })

    (lib.mkIf bootstrapEnabled {
      assertions = [
        {
          assertion = bootstrapCfg.apiKeyFile != null;
          message = "services.jellarr.bootstrap.apiKeyFile must be set when bootstrap is enabled.";
        }
      ];

      systemd.services.jellarr-api-key-bootstrap = {
        after = [bootstrapCfg.jellyfinService];
        description = "Bootstrap API key into Jellyfin database for Jellarr";
        path = [
          pkgs.coreutils
          pkgs.sqlite
          pkgs.systemd
        ];
        script = let
          dbPath = "${bootstrapCfg.jellyfinDataDir}/data/jellyfin.db";
        in
          # sh
          ''
            set -euo pipefail

            DB="${dbPath}"
            API_KEY=$(cat ${bootstrapCfg.apiKeyFile} | tr -d '[:space:]')
            API_KEY_NAME="${bootstrapCfg.apiKeyName}"

            query() {
              sqlite3 -readonly -cmd '.timeout 5000' "$DB" "$1" 2>/dev/null
            }

            # The database file appears before Jellyfin's migrations create ApiKeys
            until query "SELECT 1 FROM ApiKeys LIMIT 0;"; do
              sleep 1
            done

            # A failed read falls through to the write path rather than skipping it
            PRESENT=$(query "SELECT 1 FROM ApiKeys WHERE AccessToken='$API_KEY' LIMIT 1;" || true)
            if [ "$PRESENT" = 1 ]; then
              echo "API key already present, nothing to do"
              exit 0
            fi

            systemctl stop ${bootstrapCfg.jellyfinService}
            trap 'systemctl start ${bootstrapCfg.jellyfinService}' EXIT

            sleep 10

            sqlite3 "$DB" <<SQL
            BEGIN IMMEDIATE;
            UPDATE ApiKeys SET AccessToken='$API_KEY'
            WHERE rowid = (SELECT rowid FROM ApiKeys WHERE Name='$API_KEY_NAME' LIMIT 1);
            INSERT INTO ApiKeys (AccessToken, Name, DateCreated, DateLastActivity)
            SELECT '$API_KEY', '$API_KEY_NAME', datetime('now'), datetime('now')
            WHERE NOT EXISTS (SELECT 1 FROM ApiKeys WHERE Name='$API_KEY_NAME');
            COMMIT;
            SQL
          '';
        serviceConfig = {
          TimeoutStartSec = "5min";
          Type = "oneshot";
          User = "root";
        };
      };
    })
  ];
}
