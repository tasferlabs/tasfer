# 2026-12-31

- Security fixes in the parts Tasfer is built on. On iPhone and Android, a link you tap can no longer open a harmful page inside the app
- The phone fix needs the new version from the store
- Tasfer fits the iPhone Duo. Held open sideways, a note keeps its text off the fold, and closing or opening the phone no longer hides lines behind the keyboard. This needs the new version from the App Store
- Linking a new device no longer makes the two drop each other, and after a cancel you can enter the same code again
- Linking goes on when you close its screen, and a message says when it is done
- When two devices have different names, linking asks which one to keep. Update both devices first
- Inviting or linking someone again starts their sync again if you had paused it
- A change to a space that was cut off halfway is finished the next time Tasfer opens, and members who went missing that way come back
- Moving or deleting by word takes one press, also past spaces, punctuation and formulas
- On the web, the right-click menu opens at the pointer
- On iPhone, the round handles for moving the caret and the selection stay when a mouse or trackpad is connected
- In a browser, "Protect your notes" shows iPhone and iPad users the App Store app, and the steps that match their version of Safari
- The `tasfer` CLI installs with Homebrew, `tasfer update --auto on` keeps it up to date, and it connects directly to your devices again
- An open note uses less battery when nothing is happening
- Bug fixes and other UI changes

# 2026-12-30

- iPhone and iPad have widgets, on iOS 17 and later. Up next shows what is coming up in your calendar, on the home screen and the lock screen, and Quick capture starts a new page or event
- The widgets need the new version from the App Store
- On Mac, the menu bar has Tasfer's own actions: make, rename, move, import and export pages, format text, insert blocks, change the view and go to the calendar. The search field in the Help menu finds any of them
- Settings has a Storage tab that shows how much room Tasfer takes, by kind or by space, with your largest pages and images
- On iPhone, a message such as "Page archived" sits beside the new-page button instead of covering the search bar
- `tasfer calendar` writes your calendar to an `.ics` file other apps can read, and `tasfer host --calendar` keeps that file up to date
- In a browser, large images you add are saved again, instead of going missing after a reload. Add any that are missing once more
- On iPhone and iPad, very large edits from your other devices arrive instead of failing to save
- Bug fixes and other UI changes

# 2026-12-17

- Events and tasks can repeat: every day, week, month or year, or on your own rule. Change only one, the ones from there on, or all of them
- Get a reminder before an event, on the web, desktop and phones. Reminders are private to you, even in a shared space, and events with a time remind you 10 minutes before unless you change it in Settings → Notifications
- Phone reminders need the new version from the store; in a browser, they arrive only while Tasfer is open in a tab
- Open at login, on Mac and Windows, starts Tasfer quietly in the background so reminders arrive without opening it first
- A new Agenda view lists what is coming up, with the time left on what is happening now and the first lines of its notes
- Tick a task off right on the calendar, with a sound or vibration you pick in Settings
- All-day events sit in a row above the hours, and an event that runs past midnight shows on every day it covers
- The calendar has a small month to jump to a date, with dots on busy days, and can show week numbers
- On desktop, the week opens the day you pick wider than the rest; on phones, swipe to move between weeks
- The event panel is rebuilt around the title, and asks before you lose a new event you have started filling in
- Drag on the calendar to make an event in Day and Week
- On touch screens, selection handles follow your finger past the first and last lines, and stay whole at the edge of the page
- Update each of your devices: an older version shows a repeating event only once, and does not show ticked tasks
- Bug fixes and other UI changes

# 2026-12-13

- Tasfer has a new look: new type and colours, a new logo and app icon, and a redesigned sidebar, top bar, editor page, calendar, timeline, settings, dialogs and onboarding
- On phones, spaces open in a drawer, Settings has its own layout, and the drawer reopens on the screen you left it on
- On iPhone, menus, alerts, date pickers and sheets are the system's own
- Search runs actions too: the open page's actions, plus space, device, import, export and view actions
- Archiving a page with no subpages happens right away, with an Undo
- Tap a person's avatar to see it large, with their devices listed
- Backspace removes an empty first block
- A collaborator's caret is rounded, and its name sits beside it on the first line
- The website has a new home page with a live note you can type in, and redesigned docs
- Bug fixes and other UI changes

# 2026-11-29

- The page menu in the sidebar has single-key shortcuts: press the letter beside a row to run it
- Copy and paste keep your text as you wrote it, with no extra empty lines, surprise formulas or lost formatting
- An edit that did not reach another device is fetched the next time they connect
- Bug fixes and other UI changes

# 2026-11-23

- The iPhone and Android apps can get new versions without waiting for an App Store or Google Play release; a card in the sidebar and a row in Settings → About show when one is ready, and nothing downloads until you tap Update now or turn on Update automatically
- If a new version fails to start, the app goes back to the previous one by itself
- The Information tab in Settings is now called About
- The sidebar scrollbar stays inside its track
- The mouse cursor no longer flickers to a hand while you drag to select text
- Bug fixes and other UI changes

# 2026-11-15

- On phones, the selection handles can select part of a formula, or a formula along with the text around it, in a line or in a block equation
- The phone toolbar has caret arrows beside bold, links and formulas, and its edges fade where more buttons are hidden
- Press Math in a table cell to make a formula there, and Edit matrix works on a matrix in a table cell
- Enter inside a formula moves its right half to the new line
- Lines that mix Arabic and English show brackets, numbers, bold words, links and formulas in the right order, and quotes and code blocks mirror for right-to-left text
- Arrow keys, Backspace, Delete and double-click treat an emoji as one piece, and keep words like L'été whole
- A collaborator's caret shows inside a block equation again
- On iPhone, a page keeps its scroll spot when iOS closes the app in the background
- After a paste, the view lands on the pasted text's last line
- Bug fixes and other UI changes

# 2026-11-10

- Copy as Markdown with ⌘⇧C (Ctrl+Shift+C on Windows and Linux) or from the right-click menu; a normal copy pastes as plain words outside Tasfer
- Table cells take inline formulas: type $x$ in a cell, and formulas survive copy, paste, import and export
- Undo brings back a bullet removed with Backspace, and a todo's check mark after changing its block type
- Typing on phones is steadier: tapping away keeps the word you were typing, and keyboard suggestions, the IME candidate window and the link popover stay in place in long notes
- The mobile toolbar stays above the keyboard in iPhone Chrome and Safari
- On touch screens, touch and hold an underlined word to see spelling suggestions; the bar above the keyboard is gone
- On Android, Gboard's space-bar cursor glide and backspace glide delete now work
- `tasfer host restart` restarts a running host, and a running host can install new releases on its own
- Devices only sync with each other once they are all on this version, so update each one
- Bug fixes and other UI changes

# 2026-11-03

- Import a folder of notes, with subfolders as nested pages, and export a page with its subpages as a ZIP
- Grow or shrink the selection a step at a time with ⌃⇧⌘→ / ← (Shift+Alt+→ / ← on Windows and Linux)
- Wide tables and code blocks scroll sideways instead of being cut off
- Date fields take 12-hour times, and a whole date can be copied and pasted
- Code pasted into a code block stays exactly as pasted
- Spaces keep the same order on every device, and more settings sync between your devices
- An optional error log in Settings, off by default
- Fixed equations and recent edits that could go missing after reopening a page
- Bug fixes and other UI changes

# 2026-09-20

- Pause syncing with one of your devices, or with someone you share a space with; the choice is private to you, follows you to your other devices, and is never told to them
- The Archive is now the Timeline: alongside archived pages and spaces it lists what changed in each space — created, renamed, made personal, and who joined — with who did it and when
- Tables copy and paste like a spreadsheet; a selection covers the rectangle between its two ends, copies keep their formatting, and pasting a grid from a spreadsheet grows the table to fit
- Enter and Shift+Enter do the same thing in every block; Enter turns an empty heading, list item, quote or equation into a paragraph, and Shift+Enter leaves a code block, equation or table
- A code block shows its language as a caption above its first line.
- The spelling shortcut opens the word you just typed before jumping ahead, and spell check can now be switched on and off from the action center
- Onboarding is shorter: it creates your first space and nothing else — joining a space moved to Add space
- A collaborator's caret shows inside an inline formula, where it used to disappear
- A modified delete at the edge of a line joins the neighbouring block instead of doing nothing
- Links open in the installed app, where they could look like dead links before
- There is no "active space" any more: anything tied to a page uses that page's own space, and the move picker lists every page in the space
- The installed app's title bar and splash screen follow dark mode
- A script typed in an empty script box pairs with the same base, and the caret keeps clear of an integral sign's slanted overhang
- Cutting an equation no longer leaves a blank chip behind
- Bug fixes and other UI changes

# 2026-09-13

- Bold, italic, code, strikethrough and links keep going as you type; use the arrow keys to step out of them, like inline math

# 2026-09-12

- Typos are underlined, with suggested fixes
- Add spelling languages or your own Hunspell dictionaries; they sync across devices
- Long context menus scroll, and desktop sync stays connected in the background.
- Bug fixes and other UI changes.

# 2026-08-30

- Started writing change log
- Added table package and table functionality to the Tasfar App
- Bug fixes and improvements
