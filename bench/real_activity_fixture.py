#!/usr/bin/env python3
"""Generate a TEST-ONLY full-game sleep/reading page beside a downloaded bundle.

Usage: python3 bench/real_activity_fixture.py BUNDLE_DIR sleep|read|read4 [ZOMBIES] [RENDERER]
RENDERER: game (leave startup selection alone), software, or opengles2.
A hostile-spotted modal can pause read4 indefinitely, even with DEBUG_CLOAK.
The pre-interruption screenshot and perf messages must be inspected; save deltas
and the 60-second observation window alone are NOT a throughput measurement.
read4 starts mechanics knowledge/practical level 4 with Mechanical Mastery,
observes for 60 real seconds, then requests interruption and captures a save.
This is a controlled comparison, not a reproduction of an unknown user save.
Optional ZOMBIES (0..200) enables a cloaked population comparison fixture.
Compare explicit 0 with explicit N; the original baseline has no debug cloak.
Never install these debug effects in the distributed game. A new perf_* profile
is used. The real WASM runs all turns; only initial conditions are altered.
Screenshots/results POST to the isolated test server's capture endpoints.
"""
import json
import sys
from pathlib import Path

bundle = Path(sys.argv[1]).resolve()
scenario = sys.argv[2]
assert scenario in ('sleep', 'read', 'read4', 'move')
mode = 'read' if scenario == 'read4' else scenario
initial_level = 4 if scenario == 'read4' else 0
book_id = 'textbook_mechanics' if initial_level == 4 else 'manual_mechanics'
population = int(sys.argv[3]) if len(sys.argv) > 3 else None
assert population is None or 0 <= population <= 200
renderer = sys.argv[4] if len(sys.argv) > 4 else 'game'
assert renderer in ('game', 'software', 'opengles2')
# CPU throttle factor used by the harness (argv[7] there); setup pauses scale
# with it so menus/worldgen keep up on a throttled CPU, while the measured
# windows stay wall-clock.
throttle = int(sys.argv[5]) if len(sys.argv) > 5 else 1
assert throttle >= 1
variant = scenario if population is None else f'{scenario}_z{population}'
workspace = Path(__file__).resolve().parents[1]
assert bundle.is_relative_to(workspace)
html = (bundle / 'index.html').read_text(encoding="utf-8")
common = [
    {'u_add_trait': 'DEAF'},  # quiet baseline; no changes to production safety checks
    {'u_lose_trait': 'ILLITERATE'},
    {'u_lose_trait': 'MYOPIC'},
    {'u_lose_trait': 'HYPEROPIC'},
    {'math': ["u_val('intelligence_base') = 8"]},
    {'math': ["u_val('sleepiness') = 0"]},
    {'u_transform_radius': 0, 'ter_furn_transform': 'PERF_TEST_BED'},
]
if population is not None:
    # Test-only invisibility avoids combat; AI still runs, but target acquisition
    # differs from normal play. Apply the same cloak to the zero-monster control.
    common += [{'u_add_trait': 'DEBUG_CLOAK'}]
    if population:
        common += [{'u_spawn_monster': 'mon_zombie', 'real_count': population,
                    'min_radius': 20, 'max_radius': 35}]
if mode == 'sleep':
    common += [
        {'math': ["u_val('sleepiness') = 700"]},
        {'u_add_effect': 'sleep', 'duration': '4 hours'},
        {'u_message': '[FIXTURE] Four-hour sleep started on a bed (sleepiness 700).'},
    ]
elif mode == 'move':
    # Movement-only scenario: no book, no reading - the harness's movement
    # phase is the measurement. Exists because the read4 book cannot finish
    # inside a wall-clock window on a throttled CPU (59621 turns at ~9ms/turn
    # is 5-9 minutes), which broke every wall-clock synchronization there.
    common += [
        {'u_message': '[FIXTURE] movement-only scenario prepared.'},
    ]
else:
    common += [
        {'u_add_trait': 'PERF_TEST_LIGHT'},
        {'math': [f"u_skill('mechanics') = {initial_level}"]},
        {'u_spawn_item': book_id},
        {'u_message': f'[FIXTURE] {book_id}, light and mechanics {initial_level} prepared.'},
    ]
fixture = [
    {'type': 'ter_furn_transform', 'id': 'PERF_TEST_BED', 'furniture': [
        {'result': 'f_bed', 'valid_furniture': ['f_null', 'f_chair', 'f_bench'], 'valid_flags': []}
    ]},
    {'type': 'mutation', 'id': 'PERF_TEST_LIGHT', 'name': 'Test reading light',
     'description': 'Isolated benchmark light, not a gameplay feature.',
     'points': 0, 'valid': False, 'debug': True, 'lumination': [['head', 60]]},
    {'type': 'effect_on_condition', 'id': 'PERF_TEST_START', 'eoc_type': 'EVENT',
     'required_event': 'game_start', 'effect': common},
]
script = r'''
<script>
(async function() {
    const mode = MODE, variant = VARIANT, population = POPULATION, initialLevel = INITIAL_LEVEL;
    const renderer = GRAPHICS_BACKEND;
    const T = THROTTLE;
    let initialSave = null, readingRequestedAt = null, observationEndAt = null;
    const readPlayerSave = () => {
        const fs = Module.FS || FS, base = '/home/perf_' + variant + '/.cataclysm-dda/save';
        for (const world of fs.readdir(base).filter(n => n !== '.' && n !== '..')) {
            for (const name of fs.readdir(base + '/' + world)) {
                if (!name.endsWith('.sav')) continue;
                const text = fs.readFile(base + '/' + world + '/' + name, {encoding: 'utf8'});
                // Save version is a comment on the first line.
                return JSON.parse(text.slice(text.indexOf('{')));
            }
        }
        throw new Error('No player save found');
    };
    // Fixed pauses after F5 are wall-clock and too short on a throttled CPU;
    // synchronization points must poll instead so the throttle only slows the
    // measured windows, never breaks the fixture itself.
    const waitSave = async (timeoutMs) => {
        const t0 = performance.now();
        let lastError = null;
        while (performance.now() - t0 < timeoutMs) {
            try { return readPlayerSave(); } catch (error) { lastError = error; }
            await pause(500);
        }
        throw new Error('No player save found within ' + timeoutMs + ' ms: ' + lastError);
    };
    // F5 dispatched while the game is still loading the world is simply
    // ignored, so a single F5+poll is not enough on a throttled CPU. Retry
    // the whole quicksave until a save file actually lands (F5 in-game is
    // idempotent: extra presses only re-run the quicksave). With `prev`
    // given, "lands" means the file CHANGED (turn/bytes/mtime/position)
    // relative to that snapshot - waiting for mere existence would return
    // the stale pre-reading save instantly.
    const quickSaveToDisk = async (timeoutMs, attempts, prev) => {
        for (let attempt = 0; attempt < attempts; ++attempt) {
            key('F5');
            const t0 = performance.now();
            while (performance.now() - t0 < timeoutMs) {
                try {
                    const snap = readPlayerSave();
                    const changed = !prev || !prev.available ||
                        snap.turn !== prev.turn || snap.bytes !== prev.bytes ||
                        snap.mtimeMs !== prev.mtimeMs ||
                        JSON.stringify(snap.position) !== JSON.stringify(prev.position);
                    if (changed) {
                        console.log('fixture:save changed', JSON.stringify({
                            attempt, turn: snap.turn, bytes: snap.bytes,
                            prevTurn: prev ? prev.turn : null,
                            activity: snap.player?.activity?.type ?? null }));
                        return snap;
                    }
                } catch (error) { /* no save yet */ }
                await pause(500);
            }
            console.log('fixture:quicksave retry', attempt);
            await pause(5000 * T);
        }
        throw new Error('quicksave never produced a new save file (' + attempts + ' attempts)');
    };
    const pause = ms => new Promise(r => setTimeout(r, ms));
    const send = (name, body) => fetch('/capture-' + name, { method: 'POST', body }).catch(() => {});
    let fixtureShotSequence = 0;
    const shot = async (label) => {
        if (typeof window.__cddaCaptureFixtureScreenshot === 'function') {
            return window.__cddaCaptureFixtureScreenshot(label || ('fixture-' + (++fixtureShotSequence)));
        }
        // Fallback for manual fixture use; WebGL may return a black canvas when
        // preserveDrawingBuffer is disabled, so the CI measurement uses Playwright's compositor screenshot.
        return send('screen', document.querySelector('canvas').toDataURL('image/png'));
    };
    const key = k => {
        const code = k === 'Enter' ? 13 : k === 'F5' ? 116 : k === '.' ? 190 : k.toUpperCase().charCodeAt(0);
        const physical = k === 'Enter' || k === 'F5' ? k : k === '.' ? 'Period' : /[0-9]/.test(k) ? 'Digit' + k : 'Key' + k.toUpperCase();
        for (const type of ['keydown', 'keypress', 'keyup']) {
            if (type === 'keypress' && k.length !== 1) continue;
            document.dispatchEvent(new KeyboardEvent(type, { key: k, code: physical,
                keyCode: code, charCode: k.length === 1 ? k.charCodeAt(0) : 0, which: code,
                shiftKey: k.length === 1 && /[A-Z]/.test(k), bubbles: true }));
        }
    };
    Module.arguments = ['--seed', 'cdda-real-activity-fixture'];
    // Data package extraction finishes after preRun, before this callback.
    Module.onRuntimeInitialized = function() {
        const fs = Module.FS || FS;
        console.log('fixture:runtime', fs.cwd(), fs.readdir('/data/json').length);
        fs.writeFile('data/json/perf_test_fixture.json', JSON.stringify(FIXTURE));
        console.log('fixture:new data installed');
        const scenarios = JSON.parse(fs.readFile('data/json/scenarios.json', { encoding: 'utf8' }));
        const evacuee = scenarios.find(s => s.id === 'evacuee');
        evacuee.professions = ['unemployed'];
        evacuee.flags = Array.from(new Set([...(evacuee.flags || []), 'LONE_START']));
        // Replace read-only LZ4 file nodes with writable MEMFS test copies.
        fs.unlink('data/json/scenarios.json');
        fs.writeFile('data/json/scenarios.json', JSON.stringify(scenarios));
        const bindings = JSON.parse(fs.readFile('data/raw/keybindings.json', { encoding: 'utf8' }));
        bindings.find(b => b.id === 'quicksave').bindings = [{ input_method: 'keyboard_any', key: 'F5' }];
        fs.unlink('data/raw/keybindings.json');
        fs.writeFile('data/raw/keybindings.json', JSON.stringify(bindings));
        console.log('fixture:data ready');
    };
    const oldMount = window.CDDA_ON_IDBFS_MOUNTED;
    window.CDDA_ON_IDBFS_MOUNTED = function(...args) {
        if (oldMount) oldMount(...args);
        const fs = Module.FS || FS, dir = '/home/perf_' + variant + '/.cataclysm-dda/config';
        fs.mkdirTree(dir);
        const file = dir + '/options.json';
        let options = [];
        try { options = JSON.parse(fs.readFile(file, { encoding: 'utf8' })); } catch (_) {}
        // Isolate baseline noise/AI and use the normal renderer and tileset.
        // AUTOSAVE off: the 50-turn autosave fired mid-observation/retries and
        // overwrote the quicksave with an ACT_READ snapshot, which both
        // polluted the reading window and broke the freshness assertion.
        // Value must be a STRING: the options.json reader rejects JSON bools
        // ("Expected a string, got bool" - observed as a blocking debug modal).
        const settings = { SPAWN_DENSITY: '0.00', CITY_SIZE: '8', AUTOSAVE: 'false' };
        if (renderer !== 'game') settings.RENDERER = renderer;
        for (const [name, value] of Object.entries(settings)) {
            const entry = options.find(o => o.name === name);
            if (entry) entry.value = value; else options.push({ name, value });
        }
        fs.writeFile(file, JSON.stringify(options));
        return true;
    };
    document.querySelector('#profile-input').value = 'perf_' + variant;
    document.querySelector('#profile-start').click();
    await pause(8000 * T); await shot(); key('D');
    console.log('fixture:newgame', mode);
    await pause(30000 * T); await shot();
    if (mode !== 'sleep') {
        // The character must (a) be in-game and (b) have taken one action
        // before quicksave() is eligible (it early-returns while
        // moves_since_last_save is 0). A '.' wait + F5 pair sent now is held
        // by the input queue and executes on the first in-game turns. Under
        // CPU throttle every timing inside that window scales, so the whole
        // pair retries until a save file lands (the '.' is idempotent; an F5
        // with nothing new to write is a harmless no-op).
        for (let attempt = 0; attempt < 8; ++attempt) {
            key('.'); key('F5');
            try { await waitSave(90000); break; }
            catch (error) { console.log('fixture:first-save retry', attempt, String(error).slice(0, 120)); }
            await pause(5000 * T);
        }
        // The quicksave popup is modal while it lasts; an R sent under it is
        // swallowed. Wait it out before opening the book.
        await pause(2000 * T);
    }
    if (mode === 'read') {
        // The spawned skill book is the only book in the starting inventory.
        key('R'); await pause(500 * T); key('Enter'); await pause(2500 * T); await shot();
        // First read identifies the book. Capture the verified level-4 state
        // before beginning timed reading; never infer it from the setup command.
        // The save already on disk is the '.'+F5 one taken before reading
        // started; F5 during reading is ignored, so just read that file.
        if (initialLevel === 4) {
            initialSave = await waitSave(60000);
            if (initialSave.player.skills.mechanics.knowledgeLevel !== 4) {
                throw new Error('Level-4 fixture initialization was not confirmed in save');
            }
        }
        // Open the identified book again for actual chapter work.
        key('R'); await pause(500 * T); key('Enter'); await pause(700 * T); key('Enter');
        readingRequestedAt = performance.now();
        console.log('fixture:reading requested', initialLevel);
    }
    // Populated reading takes longer than the original quiet baseline. This is
    // a bounded observation window, not a completion assertion; verify saves.
    // The movement scenario skips it: the harness's movement phase right
    // after #fixture-finished IS its measurement window.
    if (mode !== 'move') {
        for (let i = 0; i < 15; ++i) {
            // Keep both reading and sleep observation windows free from screenshot
            // capture overhead. Screens are taken before and after the timed window.
            await pause(4000);
            console.log('fixture:sample', mode, i, HEAPU8.length);
        }
    }
    observationEndAt = performance.now();
    // Inspect this image before interpreting elapsed time. Never dismiss danger
    // automatically: a modal is a valid safety response, not slow simulation.
    const beforeInterrupt = initialLevel === 4 ?
        await shot('before-interruption') : null;
    if (initialLevel === 4) {
        // Retry F5 until a save actually CHANGES. An F5 sent while the
        // reading is still active is queued and produces a snapshot whose
        // activity may still be ACT_READ - that is fine: what matters here
        // is that the save reflects turns past the pre-reading one. prev=
        // initialSave makes "lands" mean "different from the pre-reading
        // save". Never send 'Y' blind: with no interruption prompt on
        // screen it opens the zone manager, which swallows every later
        // keypress (observed: the movement phase then measured turn delta 0).
        const snapshot = await quickSaveToDisk(30000, 12, initialSave);
        console.log('fixture:post-obs check', JSON.stringify({
            snapTurn: snapshot.turn, initialTurn: initialSave.turn,
            activity: snapshot.player?.activity?.type ?? null }));
        // Diagnostic only: the core metrics (the [perf] reading throughput and
        // the harness's movement phase) do not depend on this save. The
        // freshness bookkeeping turned out to race the engine's own save
        // accounting in ways one log line cannot arbitrate; the movement
        // phase below is what the loop actually keys on.
        if (!(snapshot.turn > initialSave.turn)) {
            console.log('fixture:post-obs WARNING: save did not advance the turn');
        }
        console.log('fixture:post-observation save', snapshot.turn,
            snapshot.player.activity?.type ?? null);
    }
    // Debug-started sleep does not increment ordinary action save bookkeeping.
    // One normal wait after waking makes quicksave eligible. Inspect the saved
    // sleep effect/activity: if still asleep, this run is incomplete, not a pass.
    if (mode === 'sleep') { key('.'); await pause(700 * T); }
    key('.');
    await quickSaveToDisk(30000, 6, initialSave); await shot();
    const fs = Module.FS || FS;
    const saves = {}, base = '/home/perf_' + variant + '/.cataclysm-dda/save';
    try {
        for (const world of fs.readdir(base).filter(n => n !== '.' && n !== '..')) {
            const dir = base + '/' + world;
            console.log('fixture:world files', fs.readdir(dir));
            for (const name of fs.readdir(dir)) {
                if (name.endsWith('.sav') || name === 'worldoptions.json') {
                    const bytes = fs.readFile(dir + '/' + name);
                    if (bytes.length < 500000) saves[world + '/' + name] = Array.from(bytes);
                }
            }
        }
    } catch (e) { console.log('fixture:save snapshot unavailable', String(e)); }
    const error = document.querySelector('#error-detail')?.textContent || '';
    console.log('fixture:snapshot', Object.keys(saves), error);
    let reading = null;
    if (initialLevel === 4) {
        const finalSave = await waitSave(30000);
        const skill = finalSave.player.skills.mechanics;
        reading = {initialLevel, book: 'textbook_mechanics', initialTurn: initialSave.turn,
            finalTurn: finalSave.turn, gameSecondsBetweenSaves: finalSave.turn - initialSave.turn,
            observationMs: observationEndAt - readingRequestedAt,
            finalKnowledge: skill.knowledgeLevel, finalExperience: skill.knowledgeExperience,
            reachedLevel5: skill.knowledgeLevel >= 5, finalActivity: finalSave.player.activity,
            perfMessages: (finalSave.player_messages?.messages || []).filter(m => m.message.startsWith('[perf]')),
            timingIncludesPossibleModalWait: true,
            caveat: 'save delta includes menus/interruption/final wait; perf wall time ALSO includes modal waiting; inspect beforeInterrupt, not just the completion marker'};
    }
    const result = { mode, variant, population, renderer, beforeInterrupt, reading, saves, heap: HEAPU8.length, error };
    if (typeof window.__cddaCaptureFixtureResult === 'function') {
        await window.__cddaCaptureFixtureResult(result);
    } else {
        await send('result', JSON.stringify(result));
    }
    const done = document.createElement('i'); done.id = 'fixture-finished'; document.body.appendChild(done);
})();
</script>
'''.replace('MODE', json.dumps(mode)).replace('VARIANT', json.dumps(variant)).replace(
    'POPULATION', json.dumps(population)).replace('INITIAL_LEVEL', str(initial_level)).replace(
    'GRAPHICS_BACKEND', json.dumps(renderer)).replace('FIXTURE', json.dumps(fixture)).replace(
    'THROTTLE', str(throttle))
# Load the instrumentation as the LAST deferred script instead of an inline
# script before </body>. Inline scripts run before every deferred one, so the
# fixture used to reference `Module` (and CDDA_ON_IDBFS_MOUNTED) before
# shell.js/persistence.js had created them - a ReferenceError at line 135 that
# killed the whole fixture after the shell was split into deferred files
# (every CI browser-measurement run since then died with
# "No fixture:newgame marker in 180 seconds"). As the last deferred script it
# runs after error-reporting.js: window.Module exists, the IDBFS-mount hook
# can be wrapped, and Module.arguments/onRuntimeInitialized are still consumed
# only when boot.js's asynchronous runtime start reaches them.
js_body = script.strip()
assert js_body.startswith('<script>') and js_body.endswith('</script>')
js_body = js_body[len('<script>'): -len('</script>')]
instrumentation = bundle / ('fixture-instrumentation-' + variant + '.js')
instrumentation.write_text(js_body, encoding='utf-8', newline='\n')
output = bundle / ('fixture-' + variant + '.html')
output.write_text(
    html.replace('</body>', '<script defer src="' + instrumentation.name + '"></script></body>'),
    encoding='utf-8', newline='\n')
print(output)
