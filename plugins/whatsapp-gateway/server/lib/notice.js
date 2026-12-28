// Shown to the owner before every link, in the terminal and through the MCP link tool.
export const LINK_NOTICE = [
  'Before you link, read this once:',
  '1. This gateway joins YOUR WhatsApp as a linked device, the same way WhatsApp Web does, using an',
  '   unofficial library (Baileys). WhatsApp does not make or approve it.',
  '2. WhatsApp can ban numbers that send bulk, unsolicited or automated messages. A ban may be',
  '   permanent. Message only people who expect to hear from you. Your own chat ("Message',
  '   yourself") is safe to use freely with your agent.',
  '3. Link only a number you own, with your own consent. Every chat and group you are in will be',
  '   copied to this computer (store.db in the gateway folder); keep this computer private.',
  '4. Sending stays OFF until you switch it on yourself ("wa-gateway sending on").',
  '5. To unlink at any time: WhatsApp on your phone > Settings > Linked devices > log out.',
].join('\n')
