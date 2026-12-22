// MCP tools for Live Cam (VirtualLens2 mode). Listed only when the user enabled
// "Allow AI to control Live Cam" and VirtualLens2 mode on the Windows desktop app.
const number = (minimum, maximum, description) => ({ type: 'number', minimum, maximum, ...(description ? { description } : {}) });
const boolean = (description) => ({ type: 'boolean', ...(description ? { description } : {}) });
const enumeration = (values, description) => ({ type: 'string', enum: values, ...(description ? { description } : {}) });
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const tool = (name, title, description, fields = {}, required = [], readOnly = false) => ({ name, title, description,
  inputSchema: object(fields, required), annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: true } });

const COORDS = 'Coordinates are meters relative to the avatar anchor (hips; fixed in the world while world lock is on). ' +
  'Zero pose = 1 m in front of the avatar viewpoint looking back at it. +x = the avatar’s right, +y = up, +z = in front of the avatar. ' +
  'yaw/pitch/roll are degrees; positive yaw turns right, positive pitch looks down. Position range is ±10 m per axis and pitch ±80°.';
const pose = {
  x: number(-10, 10), y: number(-10, 10), z: number(-10, 10),
  yaw: number(-180, 180), pitch: number(-80, 80), roll: number(-180, 180, 'Ignored when the avatar plugin has no roll.'),
};
const lens = {
  focal_mm: number(1, 2000, 'Focal length in mm, clamped to the avatar VL2 range (see livecam_get_state).'),
  f_number: number(0.5, 128, 'Aperture F-number, clamped to the avatar VL2 range.'),
  ev: number(-10, 10, 'Exposure compensation in EV, clamped to the avatar VL2 range.'),
};
const key = object({ t: number(0, 120, 'Seconds from the start.'), ...pose, ...lens }, ['t', 'x', 'y', 'z', 'yaw', 'pitch']);

module.exports = [
  tool('livecam_get_state', 'Get Live Cam state',
    'Reads Live Cam: VRChat/OSC/camera connection, whether the avatar has VirtualLens2 and the VRCPA plugin, camera and takeover state, world lock, current pose (meters/degrees), lens (mm/F/EV and ranges), focus, who is visible, VL2 resolution, last photo size, and camera-move progress. ' + COORDS,
    {}, [], true),
  tool('livecam_set_session', 'Open or close Live Cam',
    'Opens or closes the VRChat camera stream (camera) and whether VirtualLens2 follows the VRCPA pose (takeover). Opening requires the user to have opened the in-game camera first. Closing restores the original VRChat camera and VirtualLens2 settings.',
    { camera: boolean('true opens the stream; false closes it and restores settings.'), takeover: boolean('VirtualLens2 follows the VRCPA pose.') }),
  tool('livecam_move', 'Move the camera',
    'Moves relative to the current camera: forward/right in meters follow the camera view, up is vertical; turns by yaw/pitch/roll degrees. duration (s) animates the move; 0 jumps. ' + COORDS,
    { forward: number(-20, 20), right: number(-20, 20), up: number(-20, 20), yaw: number(-360, 360), pitch: number(-160, 160), roll: number(-360, 360), duration: number(0, 10) }),
  tool('livecam_set_pose', 'Set the camera pose',
    'Sets an absolute pose. Give look_at to aim the camera at a point instead of yaw/pitch. duration (s) animates the move. ' + COORDS,
    { ...pose, look_at: object({ x: number(-20, 20), y: number(-20, 20), z: number(-20, 20) }, ['x', 'y', 'z']), duration: number(0, 10) }),
  tool('livecam_set_lens', 'Set VirtualLens2 lens',
    'Sets VirtualLens2 focal length, aperture and exposure in real units. Values are clamped to the ranges configured on the avatar.', lens),
  tool('livecam_set_focus', 'Set VirtualLens2 focus',
    'Sets focus. mode point/face/selfie uses autofocus; manual uses distance (0..1 of the avatar focus range). point (image coordinates, 0..1 from the top-left) focuses on that spot or picks a face, like clicking the preview. lock freezes the focus plane.',
    { mode: enumeration(['point', 'face', 'selfie', 'manual']), distance: number(0, 1), lock: boolean(), point: object({ x: number(0, 1), y: number(0, 1) }, ['x', 'y']) }),
  tool('livecam_set_world_lock', 'World lock',
    'Locks the camera anchor in the world (true) so moves are not affected by the avatar moving, or makes it follow the avatar hips again (false). Needs a plugin version with world lock.',
    { locked: boolean() }, ['locked']),
  tool('livecam_set_visibility', 'Choose who appears',
    'Chooses what VirtualLens2 renders: the photographer (self), other players (others), UI and nameplates (ui), and items. Restored when the session ends.',
    { self: boolean(), others: boolean(), ui: boolean(), items: boolean() }),
  tool('livecam_set_grade', 'Adjust the live grade',
    'Changes the real-time color grade on the Live Cam preview; photos taken with "Open in Develop" carry it. Only light adjustments are allowed: temp, tint, exposure, contrast, highlights, shadows, whites, blacks, texture, clarity, dehaze, vibrance, saturation, hsl, colorGrading, sharpenAmount, sharpenRadius, sharpenDetail, sharpenMasking, vignetteAmount, vignetteMidpoint, vignetteRoundness, vignetteFeather, vignetteHighlights, grainAmount, grainSize, grainRoughness, lensDistortion, lensVignette, chromaticAberration. Same units as set_adjustments.',
    { adjustments: { type: 'object', additionalProperties: true, description: 'Field → value, e.g. {"exposure": 0.3, "vibrance": 15}.' }, reset_first: boolean('Start from a neutral grade.') }, ['adjustments']),
  tool('livecam_play_path', 'Play a camera move',
    'Plays a camera move and returns immediately; poll livecam_get_state for progress. Presets start from the current pose: orbit (circle around the point radius m in front, sweeping sweep degrees), dolly (move distance m along the view), crane (rise height m), pan (turn sweep degrees). custom plays keyframes (Catmull-Rom position, shortest-turn angles, optional lens per key). shots takes photos at those seconds (≥1 s apart). The whole path is checked first: if any moment leaves ±10 m or ±80° pitch it is rejected with the time and axis. Any user input stops the move. ' + COORDS,
    {
      preset: enumeration(['orbit', 'dolly', 'crane', 'pan', 'custom']),
      duration: number(0.5, 120), radius: number(0.2, 10), sweep: number(-720, 720), distance: number(-20, 20), height: number(-10, 10),
      ease: enumeration(['smooth', 'linear']),
      keyframes: { type: 'array', maxItems: 64, items: key },
      shots: { type: 'array', maxItems: 30, items: number(0, 120) },
      lock_world: boolean('Turn on world lock first (default true when supported).'),
    }, ['preset']),
  tool('livecam_stop_path', 'Stop the camera move', 'Stops the current camera move.', {}),
  tool('livecam_capture', 'Take a photo',
    'Presses the VRChat camera shutter (at most once per second). With "Open in Develop" on in the app, the new photo opens in Develop with the live grade.', {}),
  tool('livecam_get_preview', 'Preview the live view',
    'Returns the current graded Live Cam frame. Always runs the local privacy cover; if covering is unavailable the image is withheld. The frame may show other players. Off by default.',
    { max_size: number(256, 1536, 'Longest side in pixels (default 1024).') }, [], true),
  tool('livecam_set_advanced', 'Advanced VirtualLens2 settings',
    'Sets VirtualLens2 internal resolution, focus/tracking speed and scene workarounds. Restored when the session ends. Off by default.',
    {
      resolution: enumeration(['FHD', 'QHD', '4K', '8K']),
      af_speed: enumeration(['instant', 'fast', 'medium', 'slow']),
      tracking_speed: enumeration(['instant', 'fast', 'medium', 'slow']),
      far_plane: enumeration(['default', 'x10', 'x100']),
      depth_enabler: boolean(),
      depth_cleaner: enumeration(['off', 'nearest', 'farthest']),
    }),
];

/** Tools that stay disabled until the user turns them on (shared via electron/mcp-protocol.json). */
module.exports.DEFAULT_OFF = require('./mcp-protocol.json').livecamDefaultOff;
