"""The browser app, end to end: each test loads the page fresh (Tourist Male walking)."""
import os
import zipfile

import pytest


# ---------------------------------------------------------------- start-up and avatars

def test_starts_with_tourist_male_walking(app):
    p = app.page
    steps = app.js("[...document.querySelectorAll('#splash-steps li')].map(l => l.className)")
    assert steps and all(s == "done" for s in steps)
    assert p.inner_text("#avatar-pick") == "Tourist Male"
    assert "walk" in p.inner_text("#seq-pick")
    assert p.input_value("#texture") == "image"


def test_skinned_avatar_on_a_turned_node_is_upright(app):
    app.pick("avatar", "Official", "tourist female")
    assert "1.79 m tall" in app.page.inner_text("#avatar-meta")


def test_bundled_ocm_avatar_uses_its_own_images(app):
    got = []
    app.page.on("response", lambda r: got.append(r.url) if "avatars/textures/" in r.url and r.status == 200 else None)
    app.pick("avatar", "OCM", "horse")
    assert app.page.input_value("#texture") == "image"
    assert {u.rsplit("/", 1)[-1] for u in got} >= {"sile_horse.jpg", "sile_horseeye.jpg", "sile_horsetail.png"}


# ---------------------------------------------------------------- This key: the joint's actual pose

def _key_setup(app, limb="lfankle", ts=0.4):
    app.pause(); app.js(f"limboDebug.seek({ts})"); app.js(f"limboDebug.selectLimb('{limb}')")
    app.page.click("#lp-tab-key"); app.page.wait_for_timeout(200)
    return app.js("parseFloat(document.getElementById('lp-keyat').textContent.match(/\\d+/)[0]) / 1000")


def _set(app, field, value):
    p = app.page
    p.fill("#" + field, str(value)); p.dispatch_event("#" + field, "input"); p.dispatch_event("#" + field, "change"); p.locator("#" + field).blur(); p.wait_for_timeout(200)


def test_typed_value_becomes_the_actual_value(app):
    kt = _key_setup(app); app.page.uncheck("#lp-both")
    pose = lambda: app.js(f"limboDebug.V.jointPose('lfankle', {kt}, 'ground')")
    p0 = pose()
    _set(app, "lp-nf", 0)
    p1 = pose()
    assert abs(p1["rot"][0]) < 0.05
    assert abs(p1["rot"][1] - p0["rot"][1]) < 0.05 and abs(p1["rot"][2] - p0["rot"][2]) < 0.05
    for w in ("lp-nf",):
        app.page.dblclick(f'.scrub[data-scrub="{w}"]'); app.page.wait_for_timeout(200)
    assert not (app.js("limboDebug.V.P.limbAdj['lfankle']") or {}).get("nudges")


def test_mirror_gets_the_mirrored_value(app):
    kt = _key_setup(app); app.page.check("#lp-both")
    _set(app, "lp-nf", 0); _set(app, "lp-ns", 2)
    r = app.js(f"limboDebug.V.jointPose('rtankle', {kt}, 'ground').rot")
    assert abs(r[0]) < 0.05 and abs(r[1] + 2) < 0.05


def test_level_the_foot(app):
    kt = _key_setup(app, ts=1.0)
    app.page.click("#lp-level"); app.page.wait_for_timeout(300)
    assert app.js(f"limboDebug.V.levelError('lfankle', {kt})") < 0.06


# ---------------------------------------------------------------- Set floor, Lift and the foot fixes

def test_here_sets_the_floor_offset_not_the_lift(app):
    app.tool("floor"); app.pause(); app.js("limboDebug.seek(0.5)")
    app.page.click("#setfloor"); app.page.wait_for_timeout(300)
    assert abs(app.foot()) < 0.1
    assert app.js("limboDebug.V.P.lift") == 0
    assert "Floor moved" in app.page.inner_text("#floor-off")
    app.js("(() => { const e = document.getElementById('lift'); e.value = '0.05'; e.dispatchEvent(new Event('input')); })()")
    assert abs(app.foot() - 5) < 0.1


def test_snapping_tick_box_and_reset_with_undo(app):
    app.tool("floor"); app.page.check("#snap-on"); app.page.wait_for_timeout(800)
    assert app.page.get_attribute("#t-floor", "data-note") == "snapping" and "changing" in app.page.get_attribute("#t-floor", "class")
    assert app.page.is_disabled("#setfloor")
    app.page.click("#g-reset"); app.page.wait_for_timeout(500)
    assert not app.page.is_checked("#snap-on") and app.page.is_visible("#g-undo")
    app.page.click("#g-undo"); app.page.wait_for_timeout(500)
    assert app.page.is_checked("#snap-on")


def test_toes_rest_on_the_floor_behind(app):
    app.tool("floor"); app.pause(); app.page.check("#snap-on"); app.page.wait_for_timeout(600)
    before = app.foot(measure="geometry", ts=0.9)
    app.page.check("#level-toes"); app.page.wait_for_timeout(3000)
    assert before < -3 and abs(app.foot(measure="geometry", ts=0.9)) < 0.3


def test_bounce_and_heel_bend_the_leg_not_the_shin(app):
    app.tool("floor"); app.pause(); app.page.check("#snap-on"); app.page.wait_for_timeout(600)
    app.page.check("#bounce-on"); app.page.check("#level-heels"); app.page.wait_for_timeout(4500)
    assert app.foot(measure="geometry", ts=0.0) > -0.3          # the heel no longer in the floor at the landing
    moved = app.js("Math.max(0, ...['lfankle','rtankle'].flatMap(c => (limboDebug.V.P.limbAdj[c] || {nudges: []}).nudges.filter(n => n.auto).map(n => Math.max(...n.pos.map(Math.abs)))))")
    assert moved == 0                                               # no ankle moved: the shin keeps its length
    assert app.js("(limboDebug.V.P.limbAdj['lfknee'] || {nudges: []}).nudges.filter(n => n.auto).length") > 0


def test_show_original_in_set_floor_hides_only_its_own_changes(app):
    app.tool("floor"); app.pause(); app.page.check("#snap-on"); app.page.check("#level-toes"); app.page.wait_for_timeout(3000)
    fixed = app.foot(measure="geometry", ts=0.9)
    app.page.click("#g-orig"); app.page.wait_for_timeout(300)
    assert abs(app.foot(measure="geometry", ts=0.9) - fixed) > 1      # the toe fix and the snapping are both hidden
    assert "Set floor" in app.page.inner_text("#orig-text")


# ---------------------------------------------------------------- Motion

def _pick_joint(p, joint, button="#m-joint"):   # the searchable joint list: type the name, Enter
    p.click(button); p.fill("#pick-search", joint); p.keyboard.press("Enter"); p.wait_for_timeout(100)


def _amount(p, **amt):   # Motion's amount fields: yaw=, tilt=, roll= (degrees) or left=, up=, fwd= (cm)
    for k, v in amt.items():
        p.fill(f"#m-{k}", str(v)); p.dispatch_event(f"#m-{k}", "input")


def _add_motion(app, joint, kind, expr, **amt):
    p = app.page
    _pick_joint(p, joint); p.select_option("#m-kind", kind); _amount(p, **amt)
    p.fill("#m-expr", expr); p.dispatch_event("#m-expr", "input"); p.select_option("#m-span", "all"); p.click("#m-add"); p.wait_for_timeout(300)


def test_motion_wave_bob_values_and_errors(app):
    assert app.page.is_disabled("#m-add")   # at load, before the tool is clicked: every amount is 0, nothing to add
    app.pause(); app.tool("mot")
    pose = lambda c, ts: app.js(f"limboDebug.V.jointPose('{c}', {ts}, 'parent')")
    y0 = pose("head", 0.2625)["rot"][2]
    _add_motion(app, "head", "rot", "sin(2*pi*2*u)", yaw=15)
    assert abs(pose("head", 0.2625)["rot"][2] - y0 - 15) < 1.0
    t0 = pose("lfknee", 0.9)["rot"][0]
    _add_motion(app, "lfknee", "rot", "0.5*tilt", yaw=0, tilt=1)
    assert abs(pose("lfknee", 0.9)["rot"][0] - 1.5 * t0) < 0.6
    rows = app.page.locator("#m-list .m-row span")   # a shape's name in the list, the formula when it is none
    assert "· 2 waves ·" in rows.nth(0).inner_text() and "· 0.5*tilt ·" in rows.nth(1).inner_text()
    assert rows.nth(0).get_attribute("title") == "the formula: sin(2*pi*2*u)"
    app.page.fill("#m-expr", "3*sine(u)"); app.page.dispatch_event("#m-expr", "input")
    assert "unknown word" in app.page.inner_text("#m-err") and app.page.is_disabled("#m-add")
    app.page.click("#mo-orig"); app.page.wait_for_timeout(200)
    assert abs(pose("head", 0.2625)["rot"][2] - y0) < 0.3
    assert "added motions" in app.page.inner_text("#orig-text")


def test_motion_preview_shapes_and_formula_words(app):
    p = app.page; app.pause(); app.tool("mot")
    pose = lambda: app.js("limboDebug.V.jointPose('head', 0.2625, 'parent')")["rot"][2]
    y0 = pose()
    _pick_joint(p, "head"); p.select_option("#m-span", "all")
    p.click("#m-shape"); p.fill("#pick-search", "wave"); p.keyboard.press("Enter"); p.wait_for_timeout(100)
    assert "a wave" in p.inner_text("#m-shape") and "sin(" in p.input_value("#m-expr")
    _amount(p, yaw=10)
    p.check("#optbar [data-m='m-preview']"); p.wait_for_timeout(400)   # the bar's tick box is the window's
    assert p.is_checked("#m-preview") and abs(pose() - y0) > 3 and app.js("limboDebug.V.P.motions.length") == 0
    _amount(p, yaw=20); p.wait_for_timeout(400)   # live: follows the form
    y20 = pose(); assert abs(y20 - y0) > 10
    p.uncheck("#m-preview"); p.wait_for_timeout(400)
    assert abs(pose() - y0) < 0.3
    # your own formula: saved under a name, listed first, picked back
    p.fill("#m-expr", "u^2"); p.dispatch_event("#m-expr", "input")
    p.click("#m-save"); p.fill("#m-save-name", "slow turn"); p.keyboard.press("Enter")
    assert "slow turn" in p.inner_text("#m-shape") and "slow turn" in p.inner_text("#status")
    p.click("#m-shape"); p.fill("#pick-search", "wave"); p.keyboard.press("Enter")
    p.click("#m-shape"); p.fill("#pick-search", ""); p.wait_for_timeout(100)
    assert p.inner_text("#pick-list .pick-head >> nth=0") == "Your formulas"
    p.fill("#pick-search", "slow turn"); p.keyboard.press("Enter")
    assert p.input_value("#m-expr") == "u^2"
    # removing it asks first: cancel keeps it, Remove removes it
    p.click("#m-shape"); p.click("#pick-list .pick-row:has-text('slow turn') button[title=remove]")
    assert p.is_visible("#ask") and "slow turn" in p.inner_text("#ask-title")
    p.keyboard.press("Escape"); assert not p.is_visible("#ask") and "slow turn" in p.inner_text("#pick-list")
    p.click("#pick-list .pick-row:has-text('slow turn') button[title=remove]"); p.click("#ask-yes"); p.wait_for_timeout(100)
    assert "slow turn" not in p.inner_text("#pick-list") and p.is_visible("#pick-pop")
    p.keyboard.press("Escape")
    # insert a word where the cursor is; a function puts the cursor inside its brackets
    p.fill("#m-expr", "5*"); p.focus("#m-expr"); p.keyboard.press("End")
    p.click("#m-insert"); p.fill("#pick-search", "sin"); p.keyboard.press("Enter"); p.keyboard.type("u")
    assert p.input_value("#m-expr") == "5*sin(u)" and p.inner_text("#m-shape").startswith("custom")
    p.click("#m-add"); p.wait_for_timeout(300)
    assert p.inner_text("#status").startswith("Added head")


def _handle(app, k, **info):   # one drag of a Motion handle, as the view sends it (start, a move, end)
    app.js("(() => { const s = limboDebug.V.P.handlesOf(); s.drag('start', { k: '%s' }); s.drag('move', Object.assign({ k: '%s' }, %s)); s.drag('end', {}); return null; })()"
           % (k, k, info.get("js", "{}")))


@pytest.mark.parametrize("app", [(1920, 960)], indirect=True)   # a 1080p screen, less the browser's own bars
def test_every_tools_bar_fits_one_line_on_a_1080p_screen(app):
    p = app.page; app.pause()
    for t in ["adj", "skip", "floor", "seam", "mot"]:
        p.click(f"#t-{t}"); p.wait_for_timeout(200)
        assert app.js("document.getElementById('optbar').offsetHeight") <= 46, t   # one line (44 px), side panel open


def test_a_narrower_bar_drops_words_least_needed_first(app):
    p = app.page; app.pause(); p.click("#t-mot"); p.wait_for_timeout(300)
    state = lambda: app.js("""(() => { const all = [...document.querySelectorAll('#ob-mot [data-drop]')].filter(e => e.getClientRects().length || e.classList.contains('dropped'))
      .sort((a, b) => a.dataset.drop - b.dataset.drop); return all.map(e => e.classList.contains('dropped')); })()""")
    for w in (1500, 1760, 1920):
        p.set_viewport_size({"width": w, "height": 960}); p.wait_for_timeout(400)
        d = state(); k = sum(d)
        assert d == [True] * k + [False] * (len(d) - k), (w, d)   # always the least needed ones first
        if w == 1500: assert k == len(d)   # too narrow for one line: every word goes
        if w == 1920: assert k < len(d)    # room again: words come back
    # on a 1080p screen yaw, tilt and roll stay (they are drag handles), and dragging the bar's "yaw" changes it
    yaw = p.locator("#ob-mot .scrub[data-scrub='m-yaw']"); assert yaw.is_visible()
    box = yaw.bounding_box(); x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    p.mouse.move(x, y); p.mouse.down(); p.mouse.move(x + 40, y, steps=5); p.mouse.up()
    assert float(p.input_value("#m-yaw")) > 5


def test_motion_handles_rings_aim_turns_and_twist(app):
    p = app.page; app.pause(); app.tool("mot")
    h = lambda c: app.js(f"limboDebug.V.jointHeight('{c}')")
    _pick_joint(p, "lfshoulder"); p.select_option("#m-span", "all")
    assert p.inner_text("#m-twin").startswith("Right shoulder")   # the twin is the mirror until another is chosen
    spec = app.js("(() => { const s = limboDebug.V.P.handlesOf(); return s && { joint: s.joint, kind: s.kind, amt: s.amt }; })()")
    assert spec == {"joint": "lfshoulder", "kind": "rot", "amt": [0, 0, 0]}   # the rings start at no change
    _handle(app, "yaw", js="{ deg: 30 }"); assert p.input_value("#m-yaw") == "30"   # round a ring: that number alone
    _amount(p, yaw=0, tilt=400)
    tilt_axis = "new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(-1, 0, 0), 100 * Math.PI / 180)"
    round_once = "(() => { const s = limboDebug.V.P.handlesOf(), q = () => %s; s.drag('start', { k: 'aim' }); for (let i = 0; i < 4; i++) s.drag('move', { k: 'aim', pre: q() }); s.drag('end', {}); return null; })()" % tilt_axis
    app.js(round_once)   # aims: dragged round more than once it adds no turn, and keeps the one typed in
    assert abs(float(p.input_value("#m-tilt")) - 440) < 0.5, p.input_value("#m-tilt")
    p.select_option("#m-aim", "count"); _amount(p, tilt=0)
    app.js(round_once)
    assert abs(float(p.input_value("#m-tilt")) - 400) < 0.5, p.input_value("#m-tilt")   # counts turns: round once and more
    _amount(p, tilt=60); p.check("#m-preview"); p.wait_for_timeout(400)
    e0 = h("lfelbow")
    app.js("(() => { const s = limboDebug.V.P.handlesOf(); s.drag('start', { k: 'aim' }); s.drag('move', { k: 'aim', post: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, -1, 0), 0.8) }); return null; })()")
    p.wait_for_timeout(400)
    app.js("(() => { limboDebug.V.P.handlesOf().drag('cancel', {}); return null; })()")   # Escape or a right-click puts it back
    assert abs(float(p.input_value("#m-tilt")) - 60) < 0.01
    # the twin, mirrored: the right shoulder turns the same way, left and right reversed
    p.uncheck("#m-preview"); _amount(p, tilt=0, yaw=30); p.check("#m-twin-on"); p.click("#m-add"); p.wait_for_timeout(500)
    m = app.js("limboDebug.V.P.motions.at(-1)")
    assert m["twin"] == {"joint": "rtshoulder", "mirror": True}
    assert p.input_value("#m-yaw") == "0" and p.is_disabled("#m-add")   # added: the amounts go back to 0, not added twice
    p.select_option("#m-span", "all"); p.click("#mo-reset")   # reset: the window's choices as they start, the list kept
    assert p.input_value("#m-span") == "sel" and not p.is_checked("#m-twin-on") and app.js("limboDebug.V.P.motions.length") >= 1
    # what Motion turned each shoulder by, in its own frame (a steady change, 1.0 s into 2.1): the same, mirrored
    turned = app.js("""(() => { const V = limboDebug.V, out = {};
      for (const c of ['lfshoulder', 'rtshoulder']) { const w = V.jointPose(c, 1.0, 'parent').dq; const b = V.withP({ hideMotions: true }, () => V.jointPose(c, 1.0, 'parent').dq);
        out[c] = limbo.Turns.ofQ(b.clone().invert().multiply(w)); }
      return out; })()""")
    share = 1.0 / app.js("limboDebug.V.duration")
    assert abs(turned["lfshoulder"][2] - 30 * share) < 0.5 and abs(turned["rtshoulder"][2] + 30 * share) < 0.5, turned


def test_motion_range_ends_offsets_follow_turns_and_shapes_are_named(app):
    p = app.page; app.pause(); app.tool("mot")
    pose = lambda c, t: app.js(f"limboDebug.V.jointPose('{c}', {t}, 'parent')")
    _pick_joint(p, "lfknee"); _amount(p, tilt=30); p.select_option("#m-span", "times")
    p.fill("#m-from", "0"); p.fill("#m-to", "500"); p.dispatch_event("#m-to", "input")
    p.click("#m-add"); p.wait_for_timeout(300)
    base = lambda t: (p.click("#mo-orig"), pose("lfknee", t)["rot"][0], p.click("#mo-orig"))[1]
    assert abs(pose("lfknee", 0.8)["rot"][0] - base(0.8)) < 0.3   # after its range it goes back
    p.click("#m-list .m-row button:has-text('edit')"); p.select_option("#m-after", "stay"); p.click("#m-add"); p.wait_for_timeout(300)
    assert abs(pose("lfknee", 0.8)["rot"][0] - base(0.8) - 30) < 2   # or stays
    p.click("#m-list button:has-text('remove all')"); assert app.js("limboDebug.V.P.motions.length") == 0
    assert p.inner_text("#m-list") == ""; p.wait_for_timeout(400)   # nothing left to list; the main undo brings them back
    p.click("#h-undo"); p.wait_for_timeout(300); assert app.js("limboDebug.V.P.motions.length") == 1
    p.click("#m-list button:has-text('remove all')")
    # the turtle: turn the pelvis a quarter left and keep it, then move forward: it moves to the avatar's left
    _pick_joint(p, "pelvis"); _amount(p, yaw=90, tilt=0); p.select_option("#m-span", "times")
    p.fill("#m-from", "0"); p.fill("#m-to", "300"); p.dispatch_event("#m-to", "input"); p.select_option("#m-after", "stay"); p.click("#m-add")
    p.select_option("#m-kind", "pos"); _amount(p, left=0, up=0, fwd=20); p.fill("#m-from", "400"); p.fill("#m-to", "800"); p.dispatch_event("#m-to", "input"); p.click("#m-add"); p.wait_for_timeout(300)
    moved = [a - b for a, b in zip(pose("pelvis", 1.0)["pos"], (p.click("#mo-orig"), pose("pelvis", 1.0)["pos"], p.click("#mo-orig"))[1])]
    assert abs(moved[0] - 20) < 3 and abs(moved[2]) < 3, moved
    # a typed formula that is one of the shapes shows its name
    p.fill("#m-expr", "sin(2 * pi * 3 * u)"); p.dispatch_event("#m-expr", "input")
    assert p.inner_text("#m-shape").startswith("a wave") and p.input_value("#m-reps") == "3"
    p.fill("#m-expr", "u^3"); p.dispatch_event("#m-expr", "input"); assert p.inner_text("#m-shape").startswith("custom")


def test_joint_pick_keeps_the_cross_hair_and_hides_the_handles(app):
    p = app.page; app.pause(); app.tool("mot")
    assert app.js("!!limboDebug.V.P.handlesOf()")
    p.click("#m-jpick"); assert not app.js("limboDebug.V.P.handlesOf()")   # while a pick waits: no rings in the way
    x, y = app.js("limboDebug.V.jointScreen('rtknee')"); p.mouse.move(x, y); p.wait_for_timeout(200)
    assert app.js("document.querySelector('#view canvas').style.cursor") == "crosshair"
    p.keyboard.press("Escape"); assert app.js("!!limboDebug.V.P.handlesOf()")


def test_the_selected_tool_decides_what_a_joint_click_does(app):
    p = app.page; app.pause()
    until = lambda cond: p.wait_for_function(cond, timeout=15000)   # waits for the result, not a fixed time (busy machines)
    def click_joint(c, cond=None):
        """On a busy machine a click can be held past the drag threshold and count as a turn of the view:
        when the result has not come after a while, click once more."""
        for attempt in range(2):
            x, y = app.js(f"limboDebug.V.jointScreen('{c}')"); p.mouse.click(x, y)
            if cond is None:
                return
            try:
                p.wait_for_function(cond, timeout=5000 if attempt == 0 else 15000); return
            except Exception:
                if attempt:
                    raise
    p.click("#t-mot"); click_joint("lfknee", "document.querySelector(\"#optbar [data-m='m-joint']\").textContent.includes('Left knee')")
    assert not p.is_visible("#limb-panel")
    p.click("#t-skip"); click_joint("rtankle", "document.getElementById('loc-target').textContent.includes('Right ankle')")
    assert not p.is_visible("#limb-panel")
    p.click("#t-floor"); click_joint("lfknee"); p.wait_for_timeout(300)
    assert not p.is_visible("#limb-panel")   # a tool that has no use for joints leaves them alone
    p.click("#t-adj"); click_joint("lfknee", "!document.getElementById('limb-panel').hidden")
    assert "active" in p.get_attribute("#limb-panel", "class")   # the selected tool's window is lit
    app.tool("mot"); assert "active" not in p.get_attribute("#limb-panel", "class")
    p.click("#limb-panel .fp-head span >> nth=0")   # a click inside a tool's window selects its tool
    assert p.get_attribute("#t-adj", "aria-pressed") == "true" and "active" in p.get_attribute("#limb-panel", "class")
    # its joint comes from the searchable list too, and the view follows; the mirror's rings go with the tool
    p.click("#lp-name"); p.fill("#pick-search", "rtelbow"); p.keyboard.press("Enter")
    until("limboDebug.V.P.selected === 'rtelbow'")
    assert "Right elbow" in p.inner_text("#lp-name")
    app.tool("mot")
    assert app.js("limboDebug.V.P.focusOf()") is not None   # Adjust a limb's joint and its mirror are no longer marked


def test_escape_puts_a_dragged_value_back(app):
    p = app.page; app.pause(); app.tool("mot")
    box = p.locator("#g-mot .scrub[data-scrub='m-yaw']").bounding_box(); x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    p.mouse.move(x, y); p.mouse.down(); p.mouse.move(x + 60, y, steps=6)
    assert p.input_value("#m-yaw") != "0"
    p.keyboard.press("Escape"); p.mouse.up()
    assert p.input_value("#m-yaw") == "0"
    p.focus("#m-yaw"); p.fill("#m-yaw", "44"); p.keyboard.press("Escape")
    assert p.input_value("#m-yaw") == "0"


def test_review_fixes_preview_close_search_undo_ask_and_pick(app):
    p = app.page; app.pause()
    # a previewed motion never reaches what is saved: the snap is measured without it
    app.tool("floor"); p.check("#snap-on"); p.wait_for_timeout(900)
    curve0 = app.js("JSON.stringify(limboDebug.V.P.plantCurve)")
    app.tool("mot"); _pick_joint(p, "pelvis"); p.select_option("#m-kind", "pos"); p.select_option("#m-span", "all")
    _amount(p, up=20); p.fill("#m-expr", "1"); p.dispatch_event("#m-expr", "input"); p.check("#m-preview"); p.wait_for_timeout(1200)
    assert app.js("JSON.stringify(limboDebug.V.P.plantCurve)") == curve0
    p.uncheck("#m-preview"); p.wait_for_timeout(300)
    # a joint pick waiting stops when another tool is selected
    p.click("#m-jpick"); p.click("#t-seam"); assert p.get_attribute("#m-jpick", "aria-pressed") == "false" and not app.js("limboDebug.V.P.pickCursor")
    # closing a window is not using it: the tool stays
    app.tool("skip"); p.click("#t-seam"); p.click("#g-skip [data-close-win]")
    assert p.get_attribute("#t-seam", "aria-pressed") == "true"
    # Ctrl+Z while typing a search is the box's own
    n0 = app.js("document.getElementById('h-undo').title")
    p.click("#t-mot"); p.click("#optbar [data-m='m-joint']"); p.fill("#pick-search", "kn"); p.keyboard.press("Control+z")
    assert app.js("document.getElementById('h-undo').title") == n0; p.keyboard.press("Escape")
    # the confirmation window keeps its keys after a click on its text
    app.js("(() => { limbo.Ask.confirm({ title: 'Sure?', text: 'Some text.' }).then(a => { window.__ans = a; }); return null; })()")   # not waited for: we answer it
    p.click("#ask-text"); p.keyboard.press("Escape"); p.wait_for_timeout(100)
    assert not p.is_visible("#ask") and app.js("window.__ans") is False


def test_the_curves_follow_the_selected_tools_joint(app):
    p = app.page; app.pause()
    p.click("#t-adj"); assert not p.is_visible("#curves")   # no joint selected in Adjust a limb
    app.tool("mot"); _pick_joint(p, "lfknee"); p.wait_for_timeout(300)
    assert p.is_visible("#curves") and "lfknee" in app.js("String(limboDebug.V.P.focusOf().joint)")
    p.click("#t-floor"); p.wait_for_timeout(300)
    assert not p.is_visible("#curves")   # Set floor has no joint
    p.click("#t-mot"); p.wait_for_timeout(300); assert p.is_visible("#curves")


def test_motion_is_saved_in_the_file(app, tmp_path):
    app.pause(); app.tool("mot")
    _add_motion(app, "head", "rot", "sin(2*pi*2*u)", yaw=30)
    with app.page.expect_download() as dl:
        app.page.click("#save")
    f = tmp_path / "out.seq"; dl.value.save_as(f)
    assert "sin(2*pi*2*u)" in f.read_text(encoding="latin-1")   # the file's note has the formula itself, not its name
    from limbo import seq_text
    seq = seq_text.parse_text_seq(f.read_text(encoding="latin-1"))
    head = [l for l in seq.limbs if l.name.lower() == "head"][0]
    k = min(head.keys, key=lambda k: abs(k.t_ms - 267))
    assert abs(k.angle_deg - 30) < 1.0


# ---------------------------------------------------------------- Loop seam, bridges

def test_bridge_keeps_the_fit_and_floor(app):
    app.tool("floor"); app.page.check("#snap-on"); app.page.check("#level-toes"); app.page.wait_for_timeout(2500)
    app.tool("seam")
    app.page.locator("#sp-fix button", has_text="preview").first.click(); app.page.wait_for_timeout(300)
    app.page.locator("#sp-fix button", has_text="apply").first.click(); app.page.wait_for_timeout(3500)
    assert app.page.is_checked("#snap-on") and app.page.is_checked("#level-toes")
    assert app.js("Math.round(limboDebug.V.duration * 1000)") > 2100
    app.page.locator("#seam button", has_text="undo bridge").click(); app.page.wait_for_timeout(3500)
    assert app.js("Math.round(limboDebug.V.duration * 1000)") == 2100 and app.page.is_checked("#snap-on")


# ---------------------------------------------------------------- windows, settings, timeline

def test_window_opened_last_is_in_front(app):
    app.tool("seam"); app.tool("skip")
    z = lambda i: int(app.js(f"getComputedStyle(document.getElementById('{i}')).zIndex") or 0)
    assert z("g-skip") > z("seam-panel")


def test_settings_are_remembered(app, server):
    app.tool("set"); app.page.select_option("#lock-mode", "off"); app.page.uncheck("#show-axes"); app.page.wait_for_timeout(200)
    app.page.reload(); app.wait_ready()
    assert app.page.input_value("#lock-mode") == "off" and not app.page.is_checked("#show-axes")
    app.page.select_option("#lock-mode", "auto"); app.page.check("#show-axes")


def test_limb_panel_stays_on_screen(app):
    app.tool("floor"); app.page.check("#snap-on"); app.page.wait_for_timeout(500)
    app.js("limboDebug.selectLimb('lfankle')"); app.page.wait_for_timeout(400)
    lp = app.page.locator("#limb-panel").bounding_box(); tr = app.page.locator("#transport").bounding_box()
    assert lp["y"] + lp["height"] <= tr["y"] + 1


def test_shift_drag_selects_and_shift_click_plays_all(app):
    p = app.page; tr = p.locator("#track").bounding_box(); y = tr["y"] + tr["height"] / 2
    p.keyboard.down("Shift"); p.mouse.move(tr["x"] + tr["width"] * 0.2, y); p.mouse.down(); p.mouse.move(tr["x"] + tr["width"] * 0.7, y, steps=6); p.mouse.up(); p.keyboard.up("Shift")
    a, b = int(p.input_value("#r-in")), int(p.input_value("#r-out"))
    assert 300 < a < 600 and 1300 < b < 1600
    p.keyboard.down("Shift"); p.mouse.click(tr["x"] + tr["width"] * 0.9, y); p.keyboard.up("Shift"); p.wait_for_timeout(200)
    assert (int(p.input_value("#r-in")), int(p.input_value("#r-out"))) == (0, 2100)


def test_turn_180_turns_the_view_and_the_gizmo(app):
    app.page.click("#turn-btn"); app.page.wait_for_timeout(200)
    assert app.js("limboDebug.V.P.turn") is True


# ---------------------------------------------------------------- history: undo and redo across the layers

def test_undo_and_redo_step_back_through_every_kind_of_edit(app):
    p = app.page
    hist = lambda: app.js("limboDebug.hist()")
    p.wait_for_timeout(800)
    # 1. the fit: Lift 3 cm
    p.evaluate("(() => { const e = document.getElementById('lift'); e.value = '0.03'; e.dispatchEvent(new Event('input')); })()")
    p.locator("#lift").dispatch_event("change"); p.mouse.click(5, 5); p.wait_for_timeout(700)
    # 2. Set floor: snapping on (a trusted click)
    app.tool("floor"); p.check("#snap-on"); p.wait_for_timeout(900)
    # 3. Motion: a wave on the head
    app.tool("mot"); _pick_joint(p, "head"); _amount(p, yaw=10); p.select_option("#m-span", "all"); p.click("#m-add"); p.wait_for_timeout(900)
    assert hist()["undo"] >= 3, hist()
    assert app.js("limboDebug.V.P.motions.length") == 1
    p.mouse.click(700, 400) if False else None
    p.keyboard.press("Control+z"); p.wait_for_timeout(600)
    assert app.js("limboDebug.V.P.motions.length") == 0 and p.is_checked("#snap-on")
    p.keyboard.press("Control+z"); p.wait_for_timeout(900)
    assert not p.is_checked("#snap-on") and abs(app.js("limboDebug.V.P.lift") - 0.03) < 1e-6
    p.keyboard.press("Control+z"); p.wait_for_timeout(600)
    assert abs(app.js("limboDebug.V.P.lift")) < 1e-6
    p.keyboard.press("Control+Shift+z"); p.wait_for_timeout(600)
    p.keyboard.press("Control+Shift+z"); p.wait_for_timeout(900)
    p.keyboard.press("Control+Shift+z"); p.wait_for_timeout(600)
    assert app.js("limboDebug.V.P.motions.length") == 1 and p.is_checked("#snap-on") and abs(app.js("limboDebug.V.P.lift") - 0.03) < 1e-6


def test_undo_takes_back_an_applied_bridge(app):
    p = app.page; p.wait_for_timeout(800)
    app.tool("seam")
    p.locator("#sp-fix button", has_text="preview").first.click(); p.wait_for_timeout(500)
    p.locator("#sp-fix button", has_text="apply").first.click(); p.wait_for_timeout(3500)
    assert app.js("Math.round(limboDebug.V.duration * 1000)") > 2100
    p.click("#h-undo"); p.wait_for_timeout(3000)
    assert app.js("Math.round(limboDebug.V.duration * 1000)") == 2100


# ---------------------------------------------------------------- the edit signal

def test_foot_fixes_settle_after_an_edit(app):
    """Every fix on, then a limb change: the fixes re-run once and settle (they never set themselves off)."""
    p = app.page; app.pause(); app.tool("floor")
    p.check("#snap-on"); p.check("#level-toes"); p.check("#level-heels"); p.check("#bounce-on"); p.check("#level-on"); p.wait_for_timeout(4000)
    app.js("limboDebug.selectLimb('lfknee')"); p.click("#lp-tab-global"); p.wait_for_timeout(200)
    p.fill("#lp-fv", "1.2"); p.dispatch_event("#lp-fv", "change"); p.wait_for_timeout(5000)
    adj = lambda: app.js("JSON.stringify(limboDebug.V.P.limbAdj)")
    a = adj(); n = app.js("limboDebug.edits().feet || 0"); p.wait_for_timeout(2500)
    assert app.js("limboDebug.edits().feet || 0") == n, "the automatic foot fixes keep re-running after they should have settled"
    assert adj() == a and n > 0 and '"auto":true' in a


def test_window_positions_not_restored_when_remembering_is_off(app):
    p = app.page
    app.js("localStorage.setItem('limbo-window-positions', JSON.stringify({ 'g-floor': { left: '333px', top: '111px' } }))")
    app.tool("set"); p.uncheck("#remember-pos"); p.wait_for_timeout(200)
    p.reload(); app.wait_ready()
    assert not p.is_checked("#remember-pos")
    assert app.js("document.getElementById('g-floor').style.left") != "333px"
    p.check("#remember-pos")


def test_limb_panel_shows_the_recomputed_pose_after_the_foot_fixes(app):
    """The foot fixes change where the feet land; the This-key fields show the pose after that, not before."""
    p = app.page; app.tool("floor"); p.check("#snap-on"); p.wait_for_timeout(800)
    _key_setup(app, limb="lfankle", ts=0.9)
    app.js("document.getElementById('level-toes').click()"); p.wait_for_timeout(3000)   # (the limb panel covers the box)
    fields = ("lp-nf", "lp-ns", "lp-nt", "lp-nx", "lp-ny", "lp-nz")
    shown = [p.input_value("#" + f) for f in fields]
    app.js("limboDebug.selectLimb('lfankle')"); p.click("#lp-tab-key"); p.wait_for_timeout(300)
    assert [p.input_value("#" + f) for f in fields] == shown


# ---------------------------------------------------------------- the tool column and the options bar

def test_options_bar_mirrors_the_tool_window(app):
    """The bar's controls pass changes to the window's real ones and show changes made there."""
    p = app.page; app.pause()
    p.click("#t-floor"); p.check("#optbar [data-m='snap-on']"); p.wait_for_timeout(800)
    assert p.is_checked("#snap-on") and app.js("document.getElementById('g-floor').hidden")   # the window stays closed
    app.js("document.getElementById('level-toes').click()"); p.wait_for_timeout(400)
    assert p.is_checked("#optbar [data-m='level-toes']")


def test_tool_and_side_panel_are_remembered(app):
    p = app.page
    p.click("#t-seam"); p.click("#r-side"); p.wait_for_timeout(200)
    assert not p.is_visible("#side")
    p.reload(); app.wait_ready()
    assert not p.is_visible("#side") and p.get_attribute("#t-seam", "aria-pressed") == "true" and p.is_visible("#ob-seam")


def test_locate_frame_steps_through_every_time_and_finds_any_joint(app):
    p = app.page; app.pause(); p.click("#t-skip"); p.wait_for_timeout(600)
    p.click("#loc-go"); p.wait_for_timeout(600)
    assert "the lowest of all" in p.inner_text("#loc-found")
    p.click("#loc-next"); p.wait_for_timeout(400)
    assert " of " in p.inner_text("#loc-found")
    # any joint, from the search list
    p.click("#loc-target"); p.fill("#pick-search", "lfwrist"); p.keyboard.press("Enter"); p.wait_for_timeout(1200)
    assert p.inner_text("#loc-target").startswith("Left wrist")
    lows = app.js("""(() => { const V = limboDebug.V, h = []; for (let i = 0; i <= 210; i++) { V.update(i / 100); h.push(V.jointHeight('lfwrist')); } return Math.min(...h); })()""")
    t = float(p.inner_text("#time").split("/")[0]) / 1000
    assert abs(app.js(f"(limboDebug.V.update({t}), limboDebug.V.jointHeight('lfwrist'))") - lows) < 0.003
    # halfway: going up and going down
    p.select_option("#loc-cond", "mid"); p.wait_for_timeout(1200)
    words = set()
    for _ in range(2):
        p.click("#loc-next"); p.wait_for_timeout(300); words.add(p.inner_text("#loc-found").split(",")[1].split(" at")[0].strip())
    assert words == {"going up", "going down"}
