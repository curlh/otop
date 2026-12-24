# otop

A performance monitor for [Orca](https://github.com/stablyai/orca), as a sidebar panel.

The layout, graphs and colours follow [btop](https://github.com/aristocratos/btop) by Aristocratos. otop is a separate project written from scratch for Orca, not affiliated with btop.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/otop_dark.png">
  <img src="images/otop_light.png" alt="otop" width="360">
</picture>

It shows CPU, memory, network and NVIDIA GPUs of the machine Orca runs on, then all processes of that machine. A process started from an Orca chat or terminal also shows its chat or workspace. Process CPU is percent of the whole machine, as in btop: on 48 cores, one busy core is 2.1.

```sh
orca plugin install curlh/otop
```

`↑` `↓` `PgUp` `PgDn` `Home` `End` move in the list, `←` `→` change the sorting, `e` switches to the tree of Orca, its workspaces, chats and terminals, and back.

The plugin runs its own code with your user account. It lists the processes of all users by name and never shows their command lines. On Linux it reads the process list in `/proc`, the command lines of Orca's own processes to tell them apart, and the environment of your own processes only to find the Orca session id that tells which chat a process belongs to. Nothing is sampled while the panel is closed.

Only Linux has been tested. macOS and Windows are untested; there, process CPU in the tree comes from Orca. On macOS the list comes from `ps` and has no chat names. Windows has only the tree.

## License

Apache-2.0. The colours come from btop's default theme, Copyright 2021 Aristocratos, Apache-2.0.
