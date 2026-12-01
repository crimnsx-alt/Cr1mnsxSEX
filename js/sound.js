/**
 * Silent PlayStation 5 Audio Stub
 * All system sounds, WAV assets, and Web Audio synthesis are intentionally disabled.
 */

const NOOP = () => {};

class PS5AudioManager {
  constructor() {
    this._isTestingSequence = false;
  }

  get muted() { return true; }
  get isMuted() { return true; }
  set isMuted(_val) {}
  get systemSoundsEnabled() { return false; }
  get masterVolume() { return 0; }
  get navVolume() { return 0; }
  get uiVolume() { return 0; }
  get notifVolume() { return 0; }
  get musicVolume() { return 0; }
  get ambientPlaying() { return false; }
  get catalog() { return []; }
  get loadedCount() { return 0; }
  get missingCount() { return 0; }
  get _sfxVolume() { return 0; }
  set _sfxVolume(_val) {}

  saveSettings() {}
  async loadAudioFile() { return null; }
  play() {}
  testSound() {
    return { success: false, entry: null, isLoaded: false, file: "", soundKey: "" };
  }
  cancelTesting() { this._isTestingSequence = false; }
  async testAllActiveSounds(_onProgress, onComplete) {
    this._isTestingSequence = false;
    if (typeof onComplete === "function") onComplete(true);
  }
  unlockAudio() {}
  preloadCriticalSounds() {}
  toggle() { return true; }
  setSystemSoundsEnabled() {}
  setMasterVolume() {}
  setNavVolume() {}
  setUiVolume() {}
  setNotifVolume() {}
  setMusicVolume() {}
  setSfxVolume() {}
  startAmbient() {}
  stopAmbient() {}
  toggleAmbient() { return false; }
}

const SILENT_EVENT_METHODS = [
  "focusMove",
  "focusMoveInKeyboard",
  "enter",
  "cancel",
  "openHome",
  "openControlCenter",
  "closeControlCenter",
  "openOptionMenu",
  "closeOptionMenu",
  "openDialog",
  "openOsk",
  "backspace",
  "textInput",
  "switchOn",
  "switchOff",
  "sliderLevelMeter",
  "sliderStep",
  "errorInTextBox",
  "error",
  "informativeToasts",
  "interactiveToasts",
  "trophyToast",
  "platinumTrophyToast",
  "changePanel",
  "takeScreenshot",
  "joinParty",
  "leaveParty",
  "logOut",
  "purchaseUniversalCheckout",
  "errorToasts",
  "openErrorDialog",
  "navigate",
  "focus",
  "hover",
  "confirm",
  "back",
  "tick",
  "modalOpen",
  "modalClose",
  "closeDialog",
  "controlCenter",
  "chime",
  "whooshDown",
  "whooshUp",
  "micMute",
  "launch",
  "playStart"
];

for (const methodName of SILENT_EVENT_METHODS) {
  PS5AudioManager.prototype[methodName] = NOOP;
}

export const SoundEngine = new PS5AudioManager();
export const AudioManager = SoundEngine;
