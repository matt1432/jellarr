{pkgs}: let
  tests = ["activation" "bootstrap" "sanity"];
in
  builtins.listToAttrs (map (name: {
      inherit name;
      value = import ./${name}.nix {inherit pkgs;};
    })
    tests)
