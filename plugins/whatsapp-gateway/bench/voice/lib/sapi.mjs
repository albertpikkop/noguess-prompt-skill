import { run } from './common.mjs';

const SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$sapi = (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() |
  ForEach-Object { "$($_.VoiceInfo.Name) [$($_.VoiceInfo.Culture.Name)]" }
$oneCore = Get-ChildItem 'HKLM:\\SOFTWARE\\Microsoft\\Speech_OneCore\\Voices\\Tokens' -ErrorAction SilentlyContinue |
  ForEach-Object { $_.PSChildName }
@{ sapi = @($sapi); oneCore = @($oneCore) } | ConvertTo-Json
`;

/** Installed Windows voices; null off Windows. OneCore voices are listed separately: System.Speech cannot use them. */
export async function windowsVoices() {
  if (process.platform !== 'win32') return null;
  try {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT]);
    const { sapi, oneCore } = JSON.parse(stdout);
    const isHindi = (name) => /hi[-_]IN/i.test(name);
    return { sapi, oneCore, hindiSapi: sapi.some(isHindi), hindiOneCore: oneCore.some(isHindi) };
  } catch (error) {
    console.error(`could not list Windows voices: ${error.message}`);
    return { error: error.message };
  }
}
