# Guide: Converting a MIDI File into a Magic Tiles Song

This document defines the exact, self-contained workflow for an AI agent or developer to convert a `.mid` / `.midi` file into a playable beatmap JSON and register it in this module.

---

## 1. Target Beatmap Schema (`MidiBeatmap`)

Save the converted beatmap as a JSON file under `data/<songSlug>Beatmap.json` matching `MidiBeatmap` in `types.ts`:

```json
{
  "id": "song-slug",
  "title": "Song Title",
  "artist": "Artist Name",
  "bpm": 120,
  "durationSec": 210.5,
  "shortDurationSec": 75.0,
  "tiles": [
    {
      "time": 1.25,
      "lane": 2,
      "isHold": false,
      "duration": 0.25,
      "midis": [76],
      "vel": 0.72
    }
  ],
  "backingNotes": []
}
```

### Field Constraints
| Field | Constraint |
|---|---|
| `id` | Unique kebab-case identifier (used as storage/leaderboard/PvP key). |
| `title`, `artist` | Display metadata shown in Lobby, Result modal, and Leaderboard. |
| `bpm` | Rounded integer tempo of the main section. |
| `durationSec` | Full chart end time in seconds (last note end + ~1.0s tail). |
| `shortDurationSec` | End time for `Short` mode (typically `60.0`–`75.0` at a natural phrase boundary, or `durationSec` if shorter). |
| `preserveIntro` | Optional. Set to `true` to keep all accompaniment before the first playable tile. |
| `tiles` | Chronologically sorted playable notes from the lead melody only (`MidiTileNote`). |
| `backingNotes` | Chronologically sorted automatically played notes. Includes all accompaniment, harmony pitches, and any lead notes too close for a separate tile. Can be `[]` when every source note is playable. |

---

## 2. Engine Timing & Rendering Rules (Must Follow)

The gameplay engine (`components/GameplayStage.tsx`) uses fixed visual geometry:
- `BASE_SCROLL_SPEED = 670` px/sec
- `FIXED_TAP_HEIGHT = 104` px
- `MIN_HOLD_HEIGHT = 104` px
- `MIN_TILE_GAP_PX = 5` px
- `LEAD_IN_SEC = 1.45` sec (first tile is automatically shifted to arrive at `1.45s` after pressing `START`)

Tap notes keep their `104px` height and a `5px` visual gap. The game calculates one tap speed for both Short and Full using the shortest interval between consecutive taps. The base speed of `670px/s` fits gaps of about `0.163s` or longer. Holds retain the base speed and their duration-based height.

**Every consecutive pair in `tiles[]` MUST satisfy:**
1. **Strictly sorted**: `tiles[i].time < tiles[i + 1].time`
2. **Minimum inter-note gap**: keep enough time between distinct taps for a player to hit them. Use `(104 + 5) / 670` seconds to chart at the base speed. Shorter gaps increase the tap speed for the entire song.
3. **Valid lanes**: `lane` is an integer in `{0, 1, 2, 3}` (mapped to `D`, `F`, `J`, `K`).
4. **Valid piano MIDI range**: each value in `midis` is an integer in `21..108` (`A0..C8`, matching `<samplesBaseUrl>/<NoteName>.mp3`). Note that the engine plays `midis[midis.length - 1]` as the lead melody pitch on tap.
5. **Valid velocity**: `vel` in `0.55..1.0` (clamped by `MidiPianoSynth`).

---

## 3. Step-by-Step MIDI Conversion Algorithm

Run a Python script (using `mido` or `pretty_midi`) to convert `<input>.mid` into `<songSlug>Beatmap.json`:

### Step 1: Parse the MIDI and identify the lead melody
- Pair each positive-velocity `note_on` with its note-off and use the MIDI tempo map to convert note times and durations to seconds. Ignore MIDI channel `9` (GM percussion). Merge exact same-pitch, same-onset duplicates across tracks so they sound once.
- Identify the lead phrase by phrase. Use track names, channels, and score voice assignments where available, then check the melody in context. A single piano track can contain several voices, and the lead can move into a lower register or another hand. Pitch rank and hand assignment alone are insufficient.
- Send all accompaniment to `backingNotes[]`, including bass lines, chord tones, repeating patterns, and accompaniment-only introductions, breaks, and endings. Leave gaps between playable phrases when only the accompaniment is active.

### Step 2: Keep the melody playable and retain the full arrangement
- For simultaneous notes and rolled chords, identify the pitch that carries the melody and put only that pitch in `midis: [leadMidi]`. Keep the other pitches in `backingNotes[]` with their original timing. Merge attacks within `0.03s` only when they belong to the same chord, since close attacks can also be distinct melodic notes.
- Try to keep every distinct lead attack as a tile. For dense phrases, review the shortest rounded gap and the resulting tap speed before deciding which attacks are playable. Preserve the rhythm and move ornaments that are too fast to play to `backingNotes[]`.
- Place any remaining lead notes that are too close for separate tiles in `backingNotes[]` at their original timing. Each source note should sound once, through its tile or automatic playback. Normalize velocity to `0.55..0.95`.

### Step 3: Classify Tap vs Hold (`isHold`)
For each kept tile `i` with `gapToNext = tiles[i + 1].time - tiles[i].time` (or `duration + 0.5` for the final note):
- Mark `isHold = true` **only when**:
  - `duration >= 0.52` seconds, **AND**
  - `gapToNext >= duration + 0.12` (ensures the hold bar finishes cleanly before the next tile starts without clipping).
- Otherwise set `isHold = false`.
- Round `time` and `duration` to 3 decimal places; `vel` to 2 decimal places.

### Step 4: Assign 4 Playable Lanes (`0..3`)
Map MIDI pitches to lanes `0..3` smoothly so the chart feels natural to play:
- Avoid repeating the same lane back-to-back on fast notes (`if dt < 0.45 && lane === prevLane`, shift to an adjacent lane).
- Follow pitch contour: when pitch rises relative to the previous note, prefer stepping right (`+1` or `+2` mod/clamped in `0..3`); when pitch drops, prefer stepping left (`-1` or `-2`).
- Avoid awkward same-finger jumps across large distances faster than `0.18s`.

### Step 5: Compute Durations & Short Cut
- Set `durationSec` after the latest note end across both arrays, with a short tail. Make sure the last tile starts at least `0.8s` before the end and the last automatic note starts at least `0.5s` before the end.
- Pick `shortDurationSec` at a natural phrase boundary, typically near `60s–75s`, or use `durationSec` for a shorter chart. Check which notes survive the same `0.8s` tile and `0.5s` automatic-note cutoff in Short mode.
- The engine normally shifts the first tile to `LEAD_IN_SEC` and discards automatic notes that would land before time zero. For an accompaniment-only intro that starts earlier, set `preserveIntro: true` to play the original timeline after the lead-in.

---

## 4. Registering the Song & Cover Art

### Option A: Add to Built-in Default Catalog (`songs/defaultSongs.ts`)
1. Place the beatmap JSON at `src/modules/magic-tiles/data/<songSlug>Beatmap.json`.
2. *(Optional)* Place a square/landscape cover image at `src/modules/magic-tiles/assets/<songSlug>-cover.webp`.
3. Import both in `src/modules/magic-tiles/songs/defaultSongs.ts` and add an entry to `DEFAULT_MAGIC_TILES_SONGS`:

```ts
import newSongData from '../data/<songSlug>Beatmap.json';
import newSongCover from '../assets/<songSlug>-cover.webp';

// Inside DEFAULT_MAGIC_TILES_SONGS:
{
  ...(newSongData as MidiBeatmap),
  artist: 'Display Artist',
  category: 'Pop', // 'Pop' | 'J-Pop' | 'V-Pop' | 'OST'
  difficulty: 'Easy', // 'Easy' | 'Medium' | 'Hard' | 'Super Hard' (optional)
  badge: 'NEW', // 'HOT' | 'NEW' | 'CLASSIC' (optional)
  isFeatured: false,
  coverImage: newSongCover, // optional; falls back to coverTheme SVG
  coverTheme: {
    gradientFrom: '#38bdf8',
    gradientVia: '#6366f1',
    gradientTo: '#1e1b4b',
    accent: '#f9a8d4',
    motif: 'sunset-cherry',
  },
}
```

### Option B: Inject Externally from Any Host App
If reusing the module in another app without modifying `defaultSongs.ts`, pass `songs={[...customSongs]}` directly to `<MagicTilesGame songs={...} />`.

### Difficulty Tag Guidelines
- **`Easy`**: BPM ≤ ~110, `minDt >= 0.163s`, predominantly 8th/quarter-note patterns with moderate hold notes.
- **`Medium`**: BPM ~110–155, frequent 16th-note runs or rapid lane crossovers.
- **`Hard`**: BPM ≥ ~155, sustained dense 16th-note streams, frequent hold-to-tap transitions.

---

## 5. Validation Checklist Before Finishing

Before marking the new song ready, run a quick validation check on the generated JSON and project build:

1. **JSON Invariants**:
   - `tiles.length > 0`, timestamps are strictly ascending, and the shortest tap gap yields a playable scrolling speed.
   - Every `lane` ∈ `{0, 1, 2, 3}`.
   - Every MIDI value ∈ `[21, 108]`.
   - Every hold lasts at least `0.52s` and ends at least `0.12s` before the next tile, if there is one.
2. **Melody and source coverage**:
   - Compare the rendered chart to the MIDI by pitch and onset, allowing for any deliberate timing shifts. Every distinct valid source note should appear exactly once across the audible lead pitches in `tiles` and the notes in `backingNotes`.
   - Verify that every tile belongs to the lead phrase and that all accompaniment plays automatically. Check the introduction, interludes, voice changes, and ending. Review rapid lead notes in `backingNotes` to confirm that a separate tile cannot fit.
3. **Audio Samples**:
   - Confirm every `midiToNoteName(m)` used in `tiles` / `backingNotes` exists in `<samplesBaseUrl>/` (e.g. `C4.mp3`, `Eb5.mp3`).
4. **Build Check**:
   - Run `pnpm build` (`tsc -b && vite build`) and ensure `0` TypeScript or bundler errors.
5. **Runtime Smoke Test**:
   - Open the app, verify the card renders cover art, artist, and difficulty. Select the song to check its preview.
   - Click `PLAY` → `START` in both Short and Full. Verify the first and last phrases, the automatic accompaniment, and the spacing of the falling tiles.
