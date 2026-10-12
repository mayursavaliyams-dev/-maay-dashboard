# Scanner auto-start and watchdog (owner decisions 29-09-2026, items 15–18)

Nothing here runs by itself. Claude shows these to the owner and runs them only after his "yes".

## 1. The bot starts when you log on to Windows

Run this once in a Command Prompt:

```
schtasks /Create /TN "Expiry-Friday-5x bot" /TR "\"C:\Users\Admin\Downloads\Expiry-Friday-5x\start-bot.bat\"" /SC ONLOGON /RL LIMITED /F
```

- To check it: `schtasks /Query /TN "Expiry-Friday-5x bot"`
- To remove it: `schtasks /Delete /TN "Expiry-Friday-5x bot" /F`

## 2. Watchdog: a "bot down" message on Telegram, every 2 minutes, weekdays

```
schtasks /Create /TN "Expiry-Friday-5x watchdog" /TR "cmd /c cd /d C:\Users\Admin\Downloads\Expiry-Friday-5x && node tools\scanner-watchdog.js >> data\watchdog.log 2>&1" /SC MINUTE /MO 2 /F
```

The script itself does nothing outside weekdays 08:00–15:35 IST.

## 3. Telegram (only you do this; never send the token to anyone, including Claude)

> **Removed by owner** (2026-09-14, re-confirmed A16 2026-10-12): do not do this section — the bot has no Telegram sender any more; the watchdog records DOWN / back in `data/scanner-watchdog.json` only.

1. In Telegram, open **@BotFather**, send `/newbot`, and pick a name. BotFather gives you a token.
2. Send any message to your new bot. Then open `https://api.telegram.org/bot<TOKEN>/getUpdates` in your browser. `"chat":{"id":…}` is your chat id.
3. Add two lines to `.env` in the bot folder:

   ```
   TELEGRAM_BOT_TOKEN=…
   TELEGRAM_CHAT_ID=…
   ```

4. Restart the bot. The ORB page footer then shows "Telegram: on".

Until then everything works, just without phone messages. Signals still beep on the page.
