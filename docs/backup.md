# Backup and recovery

Wait for edits to save, then open **Settings → Workspace → Download backup**.
The file contains a SQLite snapshot and uploaded images, including trash.
External image links remain links. Browser preferences, AI credentials and unsaved drafts
stay on the device. Keep the unencrypted archive private and store a second copy off-device.

## Desktop

Choose **Workspace → Restore Workspace Backup…** and select a trusted personal
`.quillio` file. Quillio validates the contents and creates a separate folder.
Choose whether to switch on the next launch, then fully quit and reopen the app.
Check the page count, recent notes, databases and images before removing any old data.

**Workspace → Show Data Folder** opens the active folder. Its parent contains
the original `data` directory and any `restored-…` copies. To return to the original
workspace, quit the app and move the `active-workspace` file out of that parent folder.

## Node or Docker

Use the same or a newer version of Quillio. Only restore archives you trust.
The destination must be new and its parent directory must already exist.

```sh
npm run restore -- /path/to/backup.quillio ./restored
QUILLIO_DATA_DIR="$PWD/restored" PORT=4010 npm start
```

Verify the restored copy at http://127.0.0.1:4010. Stop the verification server before
using the same directory in the main service. To switch, set `QUILLIO_DATA_DIR` to the
absolute path and restart. For Docker, mount the restored directory at `/data`
with write access for the container's node user. Preserve the previous volume for rollback.

The archive uses gzip-compressed tar with a versioned manifest and per-file SHA-256
checksums. Verification detects corruption and does not authenticate the sender.
Allow temporary space for both the extracted workspace and the archive.

## Unsaved edits and upgrades

Reopen the same page in the same browser profile and origin to see local drafts.
Recover a draft as a separate page or download its JSON before clearing browser storage.
A title draft restores only the title. A recovered page has independent synced blocks.
After updating the server, reload any older clients before editing.

Before upgrading an existing schema the server writes a database snapshot under
`backups/` inside its data directory. This snapshot excludes uploaded images.
Keep a full workspace backup before installing an update.
