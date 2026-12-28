// The tools, as the MCP server lists them. Each maps to one method of the local service.
const chat = { type: 'string', description: 'The chat: "me" for the owner\'s own chat ("Message yourself"), a phone number with country code (e.g. +15550100), a chat or group name as shown in list_chats, or an id ending in @s.whatsapp.net, @lid or @g.us.' }

export const TOOLS = [
  {
    name: 'whatsapp_status',
    method: 'status',
    description: 'Is WhatsApp linked and connected; how many chats, groups and messages are stored; history sync progress; whether sending is on, the owner\'s own chat ids (selfChat), and the daily cap if the owner set one ("none" by default).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'whatsapp_link',
    method: 'link',
    description: 'Start linking the owner\'s WhatsApp as a linked device. Returns the consent and ban-risk notice (show it to the owner word for word before they scan), a QR code (image and PNG path) or, when a phone number is given, a pairing code to type on the phone. Only the owner can scan.',
    inputSchema: {
      type: 'object',
      properties: { phone: { type: 'string', description: 'Optional. The owner\'s own number with country code, to link with a pairing code instead of a QR.' } },
    },
  },
  {
    name: 'whatsapp_list_chats',
    method: 'listChats',
    description: 'List chats and groups, newest first, from the local store. Filter by name or number.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Part of a name or number.' },
        kind: { type: 'string', enum: ['all', 'chats', 'groups'], default: 'all' },
        limit: { type: 'integer', default: 50, maximum: 500 },
      },
    },
  },
  {
    name: 'whatsapp_list_groups',
    method: 'listGroups',
    description: 'List the groups the owner is in, with member counts.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Part of the group name.' },
        limit: { type: 'integer', default: 100 },
        refresh: { type: 'boolean', default: false, description: 'Fetch the list from WhatsApp again first.' },
      },
    },
  },
  {
    name: 'whatsapp_group_info',
    method: 'groupInfo',
    description: 'One group\'s name, description, owner, settings and every member (number, name, admin).',
    inputSchema: {
      type: 'object',
      required: ['group'],
      properties: { group: { ...chat, description: 'The group name or id.' }, refresh: { type: 'boolean', default: false } },
    },
  },
  {
    name: 'whatsapp_read_messages',
    method: 'readMessages',
    description: 'Read the latest messages of a chat or group from the local store, oldest first. Page back with "before".',
    inputSchema: {
      type: 'object',
      required: ['chat'],
      properties: {
        chat,
        limit: { type: 'integer', default: 30, maximum: 500 },
        before: { type: 'string', description: 'Only messages before this time (ISO date-time), to page back.' },
      },
    },
  },
  {
    name: 'whatsapp_search_messages',
    method: 'searchMessages',
    description: 'Search stored message text and file names across all chats, or in one chat. Every word must appear.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: { query: { type: 'string' }, chat: { ...chat, description: 'Optional: search only this chat.' }, limit: { type: 'integer', default: 30 } },
    },
  },
  {
    name: 'whatsapp_fetch_older_messages',
    method: 'fetchOlderMessages',
    description: 'Ask the phone for up to 50 messages older than the oldest stored one in a chat. The phone must be online.',
    inputSchema: {
      type: 'object',
      required: ['chat'],
      properties: { chat, count: { type: 'integer', default: 50, maximum: 50 }, waitSeconds: { type: 'integer', default: 20 } },
    },
  },
  {
    name: 'whatsapp_send_text',
    method: 'sendText',
    description: 'Send a text to a chat or group, optionally as a reply to a message and with @mentions. Refused while sending is off (the default). In the owner\'s own chat ("Message yourself") it goes at once and is never counted. To anyone else: a random pause and a typing indicator first, one at a time, and only to the chat the owner named. No daily cap unless the owner set one.',
    inputSchema: {
      type: 'object',
      required: ['chat', 'text'],
      properties: {
        chat,
        text: { type: 'string' },
        reply_to: { type: 'string', description: 'Message id to quote (from read_messages).' },
        mentions: { type: 'array', items: { type: 'string' }, description: 'Phone numbers (with country code) or ids to @mention. Groups only, usually.' },
        link_preview: { type: 'boolean', default: true, description: 'Show a preview card for the first link.' },
      },
    },
  },
  {
    name: 'whatsapp_send_file',
    method: 'sendFile',
    description: 'Send a file so it shows natively on the phone: PDF as a document with a first-page preview, PNG/JPG as a photo, MP4 as an inline video with a thumbnail, audio as a voice note. Same safety rules as send_text.',
    inputSchema: {
      type: 'object',
      required: ['chat', 'path'],
      properties: {
        chat,
        path: { type: 'string', description: 'Absolute path of the file on this computer.' },
        caption: { type: 'string' },
        as: { type: 'string', enum: ['auto', 'document', 'image', 'video', 'voice', 'audio'], default: 'auto', description: 'auto picks from the file type; document sends any file as a file; audio sends a music file instead of a voice note.' },
        file_name: { type: 'string', description: 'Name shown for a document (default: the file name).' },
        reply_to: { type: 'string' },
        mentions: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'whatsapp_download_media',
    method: 'downloadMedia',
    description: 'Save the photo, video, audio or document of a message into the media folder and return its path.',
    inputSchema: {
      type: 'object',
      required: ['chat', 'message_id'],
      properties: { chat, message_id: { type: 'string' } },
    },
  },
]

export const METHODS = new Set(TOOLS.map(t => t.method))
