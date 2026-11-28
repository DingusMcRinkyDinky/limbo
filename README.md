<div align="center">

# limbo

**Second Life and Active Worlds animations, fitted to the avatar that plays them.**

[**Open limbo in your browser**](https://dingusmcrinkydinky.github.io/limbo/)

Nothing to install. Your files stay on your computer.

Work in progress, with the newest changes: [the alpha](https://dingusmcrinkydinky.github.io/limbo/alpha/).

<img src="docs/limbo.png" alt="limbo: Tourist Male walking, with his skeleton, the tools and the timeline" width="860">

</div>

## What it does

- **Converts both ways.** Second Life `.anim` / `.bvh` to Active Worlds `.seq`, and back.
- **Fits the motion to an avatar.** Its size, its limbs, its own way of standing; arms-down or T-pose.
- **Keeps feet on the floor.** Snap footfalls, keep toes out of the ground, filter out bounces.
- **Lets you fix it by hand.** Pick a joint, see its real angles at any key, change them, compare with the original.
- **Adds motion.** A turn, a wave, a bob, or your own formula, on any joint.
- **Mends the loop.** Finds where the end does not meet the start, and bridges a missing step.

All the Active Worlds avatars and sequences come from a free mirror of the official object path and the old megapath, textures included.

## Formats

| | Reads | Writes |
|---|---|---|
| Second Life | `.anim`, `.bvh` | `.anim`, `.bvh` |
| Active Worlds sequences | text, LifeForms binary, DirectX `.seq` | all three |
| Active Worlds avatars | classic `.rwx`, `.x` (text, binary, compressed), `.assbin` | |

## Command line

```sh
uv venv .venv && uv pip install -e .
limbo convert walk.anim --avatar helmut.rwx -o out --preview
limbo serve          # the browser app, locally
```

## More

- [The browser app in detail](docs/GUIDE.md)
- [The command line in detail](docs/CLI.md)
- [How the browser app's code is laid out](docs/CODE.md)
- [Plan and findings](PLAN.md)

## Licence

limbo's own code is [MIT](LICENSE). The Active Worlds avatars, sequences and images it loads, including the OCM files bundled in `app/`, belong to their makers.
