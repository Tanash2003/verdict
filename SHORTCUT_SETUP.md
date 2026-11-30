# Setting up the "Verdict" share button on iPhone

This adds **Verdict** to the iPhone share sheet. Take a screenshot of something you like in any shopping app, tap Share, tap Verdict, and it's saved. You'll see a little banner saying "1 added".

It takes about 5 minutes, once. You need the Verdict app installed on your Home Screen and signed in first.

---

## Before you start: copy your upload key

1. Open **Verdict** and go to **Settings**.
2. Tap **Upload key** (it starts with `vt_`). Tap **Copy**.

Keep it private. Anyone with this key can add things to your list. If it leaks, tap **New key** in Settings and update the shortcut (step 6 below).

---

## Build the shortcut

Open the **Shortcuts** app (it's already on every iPhone). Tap **+** in the top-right corner. Tap the name at the top and call it **Verdict**.

Now add these actions in order. To add an action, tap the search bar at the bottom ("Search for apps and actions"), type the name shown in bold, and tap it. Blue words inside an action are things you tap to change.

### 1. Let it appear in the share sheet

Tap the **ⓘ** button at the bottom of the screen, turn on **Show in Share Sheet**, then tap **Done**.

A grey box appears at the top: *"Receive **Any** input from **Share Sheet**"*.
- Tap **Any**, tap **Clear**, then turn on only **Images**, **URLs** and **Text**. Tap outside to close.
- Tap **Continue** (the part after *"If there's no input"*) and choose **Ask For Photos**. Now you can also run it from the Shortcuts app and pick photos.

### 2. **Get Images from Input**

It should read *"Get images from **Shortcut Input**"*. Leave it as is.

### 3. **Resize Image**

It reads *"Resize **Images** to **640** x **Auto Height**"*.
- Tap **640** and type **1080**. Leave **Auto Height**.

### 4. **Convert Image**

It reads *"Convert **Resized Image** to **JPEG**"*.
- If it says something other than JPEG, tap it and choose **JPEG**.
- Tap the little arrow **>** on the action: set **Quality** to about **80%** and turn **Preserve Metadata** off.

### 5. **Get URLs from Input**

It reads *"Get URLs from **Converted Image**"*. Tap **Converted Image** and choose **Shortcut Input** instead.

This picks up the product link when an app shares one along with the picture. It's fine if there isn't one.

### 6. **Get Contents of URL**

This sends everything to Verdict.
- Tap **URL** and paste exactly:
  `https://cplznupshfpnvcffzfob.supabase.co/functions/v1/ingest`
- Tap the arrow **>** to open the options.
- **Method**: tap **GET** and choose **POST**.
- **Headers**: tap **Add new header**.
  - Key: `x-upload-token`
  - Text: paste your upload key (the `vt_...` you copied).
- **Request Body**: choose **Form**. Add two fields with **Add new field**:
  1. Choose **File**. Key: `image`. For the value, tap it and pick **Converted Image** (from the list of earlier results).
  2. Choose **Text**. Key: `url`. For the value, tap it and pick **URLs** (from step 5).

### 7. **Get Dictionary Value**

It reads *"Get **Value** for **Key** in **Contents of URL**"*. Tap **Key** and type `message`.

### 8. **Show Notification**

- Tap the text box, delete what's there, and tap **Dictionary Value** above the keyboard to insert it. Nothing else goes in the box.
- Turn off **Play Sound** if you'd rather it was silent.

Verdict sends back the exact sentence to show, such as "3 added, 1 already saved", or what went wrong.

Tap **Done**. That's it.

---

## Try it

1. Open Myntra (or any shopping app) and take a screenshot of a product.
2. Tap the screenshot thumbnail in the corner, then the **Share** button (square with an arrow), then **Verdict**. If you don't see Verdict, scroll the row of apps to the end, tap **More/Edit Actions**, and add it to Favourites.
3. You should see *"1 added"*.

You can share up to 20 screenshots at once from Photos: select them, tap Share, tap Verdict.

The first time, iPhone will ask whether Verdict may connect to "cplznupshfpnvcffzfob.supabase.co". Tap **Always Allow**.

---

## If something goes wrong

| What you see | What it means |
|---|---|
| "Couldn't save: the upload key is wrong…" | The key was mistyped or replaced. Copy it again from Settings and paste it into step 6. |
| "0 added, 2 already saved" | Those screenshots are already in Verdict, so they weren't added twice. |
| An empty banner | Verdict couldn't be reached (no internet?). Try again. |
| Nothing happens when sharing a link on its own | Verdict needs a screenshot. Take one of the product and share that (the link can come along with it). |
| "Allow Verdict to connect?" every time | Tap **Always Allow** once. |

---

## Notes for whoever maintains this

- Endpoint and fields are defined in `CONTRACTS.md` §8.1: multipart `image` (1 to 20 files, max 8 MB each, JPEG/PNG/WebP), optional `url` and `text`, header `x-upload-token`. The response is `{ added, duplicates, item_ids, message }`, or `{ error, message }` with a 4xx/5xx status. The Shortcut shows `message` as-is.
- A list of images placed in a single Form **File** field is sent as repeated `image` parts in one request. If an iOS version ever sends only the first, wrap actions 2 to 6 in **Repeat with Each** (one request per image).
