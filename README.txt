LLCORD — browser version
======================================

This is a private peer-to-peer chat that runs entirely in a browser. There is no
Windows app, no account server, no message database, and no paid hosting.

HOW TO USE
----------
Option A — portable single file:
  Open "LLCord.html" in Chrome or Edge.
  You can also send that one file to a friend.

Option B — normal website:
  Upload the files in this folder to any free static host, for example GitHub
  Pages, Cloudflare Pages, or Netlify. Everyone opens the same URL.
  The URL is interchangeable: host it anywhere and send the new link.

For the most reliable WebRTC connections, use the hosted HTTPS URL rather than
opening the HTML directly from your computer.

ROOM NAME
---------
The room shown in the chat is Looeys Little Circus. The private room code is
baked in and is hidden everywhere. There is no invite button; share the
website link or the LLCord.html file. The signup screen shows only the account form,
with no room banner or setup fine print.

WHAT WORKS
----------
- Room chat and direct messages
- Accounts with names, icons/colors, profile pictures, and passwords
- Saved accounts/identities in this browser; click "Log in" on a saved account
  to switch without entering its password again
- Attachments, images, GIFs, inline previews, and chunked file transfer
- Discord-style replies with an arrow and a smaller original message; replies to
  your messages get a green chatbox on your screen only
- The account named Cypherus is the local admin; only admins/dev mode can delete
  messages and rename room/chat titles
- Gear button (or Ctrl+Shift+D/F12) opens the developer panel with PIN
  THESCARYARACHNIDISKEY
- Dev panel stays unlocked until the page is closed. Saved/offline accounts are
  view-only there. Use super / master access to log into or delete saved
  accounts and to delete offline saved history.
- Green accents on the same gray/black base theme

FILE PRIVACY
------------
File links inside chat use random tokens, not your computer path. Your browser
username/folder name is never sent to friends and is not stored in chat history.
File names themselves are still sent so friends know what they received.

BROWSER FILE SAVING
-------------------
Incoming files download through the browser. For large files, open the dev
panel, choose "Choose download folder", and allow folder access. Files then
stream straight to that folder instead of being held in browser memory.

LIMITS
------
- Accounts and history are stored in this browser only. Clearing site data
  removes them. Different browsers/devices do not share accounts.
- The dev PIN and room password are inside the page code, so anyone who knows
  how to inspect a website can find them.
- Admin status is local. Anyone on another browser can name themselves Cypherus
  there; there is no central server to verify identity.
- Admin rename/delete actions affect only this browser. Peers keep their own
  titles and saved copies of messages.
- A truly global "one name per person" system needs a central server. This
  version blocks duplicate names only among accounts saved in one browser.
- Everyone must be online at the same time. There is no offline delivery.

The private room code and password are in config.js. Change them there before
hosting if you need a different room; they are never shown in the chat UI.
