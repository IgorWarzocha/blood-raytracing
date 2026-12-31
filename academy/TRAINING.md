# Retrain the Low Orbit pilots

[Blood ML](https://github.com/IgorWarzocha/blood-ml) supplies the CPU trainer and inference code. Low Orbit generates the training examples, exports the weights and runs the model locally for each pilot.

Use Blood 0.0.28 and Bash on Linux. From the game root, run:

```sh
git clone https://github.com/IgorWarzocha/blood-ml.git /tmp/blood-ml
tools/train-pilot /tmp/blood-ml
```

The script reads [commit f9f1453](https://github.com/IgorWarzocha/blood-ml/commit/f9f145380d5cdf5956f91cb31233c4050249dc02) from that clone. It builds the upstream trainer and a copy of the game in a temporary directory. Blood may fetch the trainer's locked CSV dependency on first use. After the checks pass, the script replaces two files in `pilot/src`:

* `predict.blood` comes from `template/lib.blood` in Igor Warzocha's Blood ML. Only the single-row SIMD function remains, private to the pilot package.
* `model.blood` contains the trained coefficients and parity tests against Blood ML's scalar reference. The exporter folds feature scaling into the weights.

The game needs neither the clone nor the training data. The pinned repository has no licence file. Confirm permission before redistributing the copied code.

## What the network learns

Each pilot considers its four nearest opponents. The input describes the current contact and relative motion over the previous half second. Patrols come from `battle.patrol` in the game. Damage and prior locks are seeded scenarios, not battle logs. A ship can start idle or target one nearby opponent. Those assignments determine pressure, focus and who needs cover.

The teacher samples both ships' actual patrols 0.25, 0.5 and 0.75 seconds ahead. It estimates firing opportunities from distance and weapon arc. Press rewards shots on valuable targets. Screen trades some fire for interrupting a threat to an ally. Evade values the exposure a ship could avoid. Only the teacher sees future poses. These are proxy values on unchanged patrols, not simulated kills or measured win rates.

## Reference run

Both fleet sizes share a time group. The 48 groups start 2.73 seconds apart, so their observation and forecast windows do not overlap. Groups 0 to 31 supplied 98,304 training rows. Groups 32 to 39 supplied 24,576 validation rows. Groups 40 to 47 supplied 24,576 test rows.

Blood ML trained with Adam, seed 42 and a 100 epoch limit. Validation standardised MSE was 0.1165 for 16 hidden units and 0.1027 for 32. The selected network has 14 inputs, 32 ReLU units and three outputs, or 579 parameters occupying 2,316 bytes.

On 6,144 held-out decisions, mean teacher utility was **0.2302** for the exported pilot, **0.0845** for always attacking the nearest enemy and **0.2604** for the best legal choice with foresight. The pilot beat the baseline in all eight time groups. It chose 4,681 attacks, 1,107 screens and 356 evasions.

Encounter CSV SHA-256 on Linux x86-64 with Blood 0.0.28 build de7e0ab5:
`c969904847bd8d5692877daa1b39fbada4941295f03d76bdceba44371c1437c0`.

## Check the current pilots in flight

Run `tools/train-pilot --replay` without a Blood ML clone to evaluate the checked-in weights. Training also runs this check after export. Neither run uses replay results to choose weights.

Each fleet size flies one deterministic battle. Every ninth tick, the evaluator takes a snapshot just before the next watch issues orders. It samples 32 watches over 36 seconds, rotating through all four watches equally. Each pilot due to act flies two orders from the same position, velocity and damage state: its game decision and a direct attack on the nearest opponent. Both use the game's steering and collision avoidance.

At 0.25 and 0.5 seconds, the evaluator compares both paths with the same opponents from the continuing battle. It skips pilots destroyed in the replay. **In arc** counts windows where the pilot still has a live target within its weapon arc and range. **Incoming** counts enemy locks with that same opportunity against the pilot. Several enemies can threaten one pilot in a window. Higher outgoing and lower incoming counts are preferable.

The check measures geometry from hull centres. It ignores weapon cooldowns, obstructions and whether a shot would hit. Opponents react to the game pilot, not to the alternative path. This tests one order at a time, not how two competing fleets would finish a battle.
