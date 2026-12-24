# Screenshots

Uploads are stored as WebP, quality 80, at most 1024 px wide (BMK-80). PNG, JPEG and WebP files are
accepted, and PNG and JPEG files stored before that are still served.

Why WebP: on 20 captures from production it took 90 % off the weight at the same resolution. AVIF
saved about two points more and took over ten times longer to encode. `next/image` does not apply,
because the API sends the picture as a `data:` URL behind the session.

## Converting the older files

On the server, from the backend folder. Without `--apply` it measures and writes nothing.

```bash
NODE_ENV=production node scripts/convert-screenshots.js --dir /path/to/screenshotsUpload
```

```bash
NODE_ENV=production node scripts/convert-screenshots.js --dir /path/to/screenshotsUpload --apply
```

- Run it as the user that owns the files, so the API can still delete them.
- Each original moves to `_originals/<user id>/` with its name unchanged. Delete that folder once the
  converted pictures have been checked; until then the disk holds both.
- A run that stops half way can be started again.
- Files that are missing, unreadable, or no smaller as WebP are listed and left as they are.
- It does not send the converted files to the per-upload backup copy. The fleet backup picks them up
  from the folder.
