// Puts the assistant together from its parts, for the background run and for "wa-assistant check".
import { loadConfig } from '../../lib/config.js'
import { paths as gatewayPaths } from '../../lib/paths.js'
import { Assistant } from './assistant.js'
import { CodexBrain } from './brain.js'
import { findCodex } from './codex.js'
import { Memory } from './memory.js'
import { Sheets } from './sheets.js'
import { DriveSheets } from './drive-sheets.js'
import { Voice } from './voice.js'

export function gatewayFfmpeg(P) {
  try { return loadConfig(gatewayPaths(P.gatewayHome).config).ffmpegPath || 'ffmpeg' } catch { return 'ffmpeg' }
}

export function buildParts({ P, settings, onSettings = () => {} }) {
  const memory = new Memory(P)
  memory.ensure({ name: settings.name })
  const codex = findCodex({ settings })
  const brain = new CodexBrain({ codex, settings, P, onSettings })
  return {
    memory, codex, brain,
    sheets: new Sheets({ P, drive: new DriveSheets({ P, settings, codex, brain }) }),
    voice: new Voice({ P, settings, ffmpeg: gatewayFfmpeg(P) }),
  }
}

export function buildAssistant({ P, settings, rpc, log, onSettings, commands }) {
  const parts = buildParts({ P, settings, onSettings })
  return new Assistant({ rpc, brain: parts.brain, sheets: parts.sheets, voice: parts.voice, P, settings, memory: parts.memory, log, commands })
}
