DAILY FIVE ON YOUR PC
=====================

This is your job tool running on your own computer instead of online.
Only this PC can open it. Everything lives in E:\DailyFive.

What still goes on C: (Windows decides this, it can't be moved):
  - WSL, the part of Windows that Docker needs (installed by Windows itself)
  - Docker Desktop's small settings file
  - your web browser's own data (the page is opened in your normal browser)
Everything else - the tools, the database, Docker's storage, backups, logs, temporary files - is on E:.

You need: Windows 10 or 11, about 10 GB free on E:, and internet for the downloads.
A USB flash drive works but is slow. An external SSD or an internal E: drive is better.


STEP 1 - Put the folder on E:
-----------------------------
Unzip the download so that this file is at:  E:\DailyFive\DailyFive.cmd
Before unzipping: right-click the zip > Properties > tick "Unblock" > OK.
That stops Windows asking about every file.


STEP 2 - Install Docker Desktop onto E:  (one time)
---------------------------------------------------
Docker runs the database. It's free for personal use.

  a. Download "Docker Desktop for Windows" from https://www.docker.com/products/docker-desktop/
     and save the installer into E:\DailyFive
  b. Click Start, type  cmd , right-click "Command Prompt", choose "Run as administrator"
  c. Paste these two lines (press Enter after each):

       cd /d E:\DailyFive
       start /w "" "Docker Desktop Installer.exe" install --accept-license --installation-dir=E:\Docker\Program --wsl-default-data-root=E:\Docker\Data

  d. Restart the PC if it asks. Open Docker Desktop. You can skip signing in.
     Wait until the bottom-left corner says "Engine running".
  e. In Docker Desktop: Settings > General > untick "Send usage statistics".

Already have Docker Desktop?  Settings > Resources > Advanced > "Disk image location" >
choose E:\Docker\Data > Apply & restart. That moves its storage to E:.


STEP 3 - Download the tools  (one time)
---------------------------------------
Double-click E:\DailyFive\DailyFive.cmd and type 2.
It downloads Node.js and the Supabase tool into E:\DailyFive\tools (about 70 MB).
Windows may ask whether to allow the file to run: choose "More info" > "Run anyway".


STEP 4 - Copy your data from the online version  (one time)
-----------------------------------------------------------
Because of the account incident, change the online database password first:
  a. Open https://supabase.com/dashboard and your project
  b. Project Settings > Database > "Reset database password". Keep the new password somewhere safe.

Then:
  c. In the dashboard click "Connect" at the top, choose "Session pooler", and copy the
     connection string (it starts with postgresql://postgres.)
  d. In the Daily Five menu type 3, paste the connection string, then type or paste the new password.
     Nothing shows on screen while you paste: that is on purpose.
  e. The first time, Docker downloads about 2 GB onto E:. Then it copies your jobs, companies,
     settings and accounts. At the end it says "Done: ... jobs, ... companies, ... people".


STEP 5 - Save your JSearch key  (one time)
------------------------------------------
Online keys are not copied (on purpose). Because of the incident, make a new key first:
in RapidAPI, open your app's keys page, add a new key and delete the old one.
Then type 4 in the menu and paste the new key.


STEP 6 - Use it
---------------
  1. Open Docker Desktop (wait for "Engine running")
  2. Double-click E:\DailyFive\DailyFive.cmd and type 1
  3. Your browser opens  http://127.0.0.1:5173  - sign in with the same email and password as before

Keep the black Daily Five window open while you work (you can minimise it). While it's open:
  - the first start each day fetches new jobs (careers pages, Remotive, JSearch), scores them
    and picks today's five. It takes 5-15 minutes. A Windows notification says when they're ready.
  - picks are refreshed every hour, and jobs are fetched again once the last fetch is 20 hours old
  - a backup is saved after every fetch in E:\DailyFive\data\backups (the newest 30 are kept)

When you're done for the day, type 8 (Stop) - it backs up first - then quit Docker Desktop.
If E: is a USB drive, ALWAYS stop first before unplugging it. Docker keeps the database on E:,
and pulling the drive out while it runs can damage it.


THE MENU
--------
  1  Start Daily Five           opens the app, fetches jobs when due
  2  First-time setup           downloads the tools (safe to run again)
  3  Copy my data from online   one time; can be repeated to start over from the online data
  4  Save my JSearch key
  5  Fetch jobs now             even if it already ran today
  6  Back up now
  7  Restore a backup           puts an earlier backup back (your current data is backed up first)
  8  Stop Daily Five            backs up, then stops the database
  9  Status                     shows whether it's running, data counts, last fetch and backup


AFTER IT'S WORKING: SWITCH OFF THE ONLINE COPY
----------------------------------------------
Once you've used the PC version for a week or two and you're happy:
  - Supabase dashboard > Project Settings > General > "Pause project". Nothing online runs any more
    and nobody can reach it. You can delete the project later if you want it gone for good.
  - The online app, the phone app and your friends' access stop working at that point.
    Their accounts are copied to your PC, but they can't reach your PC.


SAFETY
------
  - Only this PC can open Daily Five. Every start checks that the database isn't reachable from
    other devices on your Wi-Fi, and refuses to run if it is.
  - E:\DailyFive\data holds your data and backups, including the sign-in records.
    If E: is a USB drive, protect it: in File Explorer right-click E: > "Turn on BitLocker"
    (BitLocker is in Windows Pro; on Windows Home, keep the drive somewhere safe).
  - Nothing is uploaded anywhere. The only internet traffic is fetching job listings
    (company careers pages, Remotive, JSearch) and the one-time downloads.


IF SOMETHING GOES WRONG
-----------------------
  "Docker isn't running"        open Docker Desktop and wait for "Engine running"
  "Port 5173 is in use"         Daily Five is already open in another window
  A step says "didn't work"     it tries again the next hour; details are in E:\DailyFive\data\logs
  Anything else                 type 9 (Status), and send me the message on screen
