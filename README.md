# Study Map (desktop app)

Your study map as a real app for Mac and Windows. It works offline, keeps a copy on each laptop,
and syncs between them through a folder in Google Drive.

## 1. Get the installers (one time, about 10 minutes)

1. Make a free account at github.com, then create a new **private** repository called `study-map`.
2. In the new repository choose **Add file, then Upload files**. Drag in everything from this folder.
   Include the hidden `.github` folder. In Finder on a Mac, press Cmd+Shift+. (period) to show hidden folders.
   Do not upload a `node_modules` folder. Then press **Commit changes**.
3. Open the **Actions** tab, choose **Build apps** on the left, press **Run workflow**, and wait 5 to 10 minutes.
4. Open the finished run and scroll to **Artifacts** at the bottom. Download
   `study-map-macos-latest` (for the Mac) and `study-map-windows-latest` (for the Windows laptop). Unzip each one.

## 2. Install

**Mac.** Open the `.dmg` and drag Study Map into Applications.
Use the file ending in `arm64` for an Apple Silicon Mac (M1 or newer), or `x64` for an older Intel Mac.
The first time, right-click the app, choose **Open**, then **Open** again. If macOS says the app is "damaged",
open Terminal once and run: `xattr -cr "/Applications/Study Map.app"`

**Windows.** Run the `.exe`. If Windows shows "Windows protected your PC", choose **More info**, then **Run anyway**.
Then right-click Study Map in the Start menu and choose **Pin to taskbar**.

## Updating to a newer version

Download the new installer the same way and install it over the old one (on a Mac, drag it into Applications and
choose Replace). Your subjects and files are not touched. Update **both** laptops before using them again, and do not
reopen an old version after you have opened the new one.

## 3. First launch

Choose **Use Google Drive** (or **Choose a folder** and pick My Drive). The app creates a folder named
`Study Map Data` there. On your second laptop choose the same Google Drive folder and your map appears.

For offline use, in Google Drive right-click the `Study Map Data` folder and choose **Offline access, then
Available offline**. The app also keeps its own copy on each laptop, so it always opens.

## Subjects

When the app opens it asks what you want to study. Each subject (Cybersecurity, Japanese, Theology, and any you add)
is its own full study map with its own categories, tasks, hours, rank and 7-day view. Use the pencil on a subject card to
rename, recolor or delete it, and click the subject name at the top left to return to the list.
Each subject is saved as its own file in `Study Map Data`, so studying different subjects on different laptops never collides.
A map from the earlier single-subject version moves into a **Cybersecurity** subject automatically.

## Moving your current map over

In the web version open the menu, choose **Backup and restore**, and press **Copy**. In the desktop app open the
menu, choose **Backup and restore**, paste, and press **Load pasted backup**. Files attached in the web version
do not come across; attach them again in the desktop app.

## If both laptops are edited at the same time

The newer change wins, and the other version is saved in `Study Map Data/backups` as a file starting with
`conflict-`. Daily backups are kept there too.

## For developers

`app/index.html` is the app page and is edited directly. Run the app locally with `npm install` then `npm start`.
