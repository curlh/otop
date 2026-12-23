# otop

A performance monitor for [Orca](https://github.com/stablyai/orca), as a sidebar panel.

The layout, graphs and colours follow [btop](https://github.com/aristocratos/btop) by Aristocratos. otop is a separate project written from scratch for Orca, not affiliated with btop.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/otop_dark.png">
  <img src="images/otop_light.png" alt="otop" width="360">
</picture>

It shows CPU, memory, network and NVIDIA GPUs of the machine Orca runs on, then the CPU and memory of Orca itself and of each workspace, with its chats and terminals. Process CPU is percent of one core, as in top, so it can pass 100.

```sh
orca plugin install curlh/otop
```

`↑` `↓` `PgUp` `PgDn` `Home` `End` move in the list, `←` `→` change the sorting.

The plugin runs its own code with your user account. On Linux it reads the process list in `/proc`, and the environment of your own processes only to find the Orca session id that tells which chat a process belongs to. Nothing is sampled while the panel is closed.

Only Linux has been tested. macOS and Windows are untested; there, process CPU is the number Orca reports.

## License

Apache-2.0. The colours come from btop's default theme, Copyright 2021 Aristocratos, Apache-2.0.
