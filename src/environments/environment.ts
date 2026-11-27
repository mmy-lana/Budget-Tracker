export const environment = {
  production: false,
  firebase: {
    apiKey: process.env['NG_APP_FIREBASE_API_KEY'] || '',
    authDomain: typeof window !== 'undefined' ? window.location.host : 'positive-harbor-723.firebaseapp.com',
    databaseURL: process.env['NG_APP_FIREBASE_DATABASE_URL'] || '',
    projectId: process.env['NG_APP_FIREBASE_PROJECT_ID'] || '',
    messagingSenderId: process.env['NG_APP_FIREBASE_MESSAGING_SENDER_ID'] || '',
    appId: process.env['NG_APP_FIREBASE_APP_ID'] || ''
  },
  // SEC-002: the Telegram bot token is a server-side secret. It must never
  // appear on the client env surface (it is read only by the serverless
  // webhook from TELEGRAM_BOT_TOKEN; see .env.example / SECURITY_RUNBOOK.md).
  authorizedChatIds: (process.env['NG_APP_TELEGRAM_AUTHORIZED_CHAT_IDS'] || '')
    .split(',')
    .map((id: string) => id.trim())
    .filter(Boolean)
};