# Submerged camera profile

The optional `submergedSurveillance` object belongs to a game and architecture profile. Omit it unless all four fields have been verified together for the installed mod. The base game’s planet surveillance fields describe a different minigame.

Each field is a path relative to the active minigame. Use one to 32 unsigned 32-bit offsets. An unresolved path cannot be published.

| Field | Final value | Meaning |
| --- | --- | --- |
| `tabCount` | Int32 | Length of the camera tab array, exactly seven |
| `selectedCam` | Int32 | Selected tab, zero through six |
| `lowerRecordingActive` | Byte | Lower deck recording indicator active, zero or one |
| `upperRecordingActive` | Byte | Upper deck recording indicator active, zero or one |

Tabs zero through two select the lower deck. Tabs three through six select the upper deck. The selected indicator must be active and the other inactive. The client also checks the local player's distance from the security console and suppresses camera audio during communications sabotage. Ordinary proximity audio works without this object.

Verify tab changes, individual camera outages, communications sabotage, closing the console, and leaving a match on each supported build before publishing. The inventory check validates the field structure only. It cannot verify the running mod.

See the mod's [camera selection and recording indicators](https://github.com/SubmergedAmongUs/Submerged/blob/19afc6c8f4d48ce08360a711448e09f28f9a57fa/Submerged/Minigames/CustomMinigames/Surveillance/SubmarineSurveillanceMinigame.cs) and [deck transition rules](https://github.com/SubmergedAmongUs/Submerged/blob/19afc6c8f4d48ce08360a711448e09f28f9a57fa/Submerged/Floors/FloorHandler.cs).
