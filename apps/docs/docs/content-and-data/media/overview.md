---
sidebar_position: 1
title: Media Library & CDN
description: Organize images, video, and files in folders, transform them, and serve them fast over a CDN.
---

# Media Library & CDN

The **media library** stores your images, video, and files, keeps them organized, and
serves them quickly. Media plugs into components like **Image** and **Video** and into the
theme's favicon.

![The Media page in the Aglyn console: the site library in the Grid view, with its folder rail, the Filters and Search toolbar beside the Sort control, a folder card and thumbnails](/img/media/media-page.png)

A site's **Media** page has two tabs: **This site**, the site's own library, and
**Organization (shared)**, the workspace assets this site may use. The organization
library loads only when you open its tab.

```mermaid
flowchart LR
  U[Upload] --> Org["Organize<br/>(folders, tags, metadata)"]
  Org --> Tr["Transform<br/>(crop, resize)"]
  Tr --> CDN["CDN delivery<br/>(stable URLs, WebP)"]
  CDN --> Site[Live site]
```

:::info Plan availability
**Free** with storage quotas. **CDN delivery** with WebP variants is on **every
plan**, free included; document uploads and higher storage are gated by plan. Video
uploads are paused on every plan for now — see [Upload](#upload).
:::

## Two libraries {#two-libraries}

Every site has a media library of its own, and the workspace has one more that its sites
share. A site's **Media** page shows both, as two tabs, so you upload where the file
belongs and pick from either one.

### This site's library {#site-library}

The **This site** tab is the site's own library: files only this site uses, organized in
folders and served over the CDN. Upload here for anything specific to the site — its
photos, its downloads — and it stays out of every other site's picker.

### The organization library {#organization-library}

The organization's **Media** page holds the workspace's shared library — folders,
uploads, editing and a storage meter — for assets more than one site uses, such as a
logo or brand photography. A site sees it on its **Organization (shared)** tab, limited
to the assets [shared with that site](#who-an-asset-is-shared-with).

### Which library a file belongs in {#which-library}

- **This site's library:** anything only that website uses: product and collection
  photos, page and section photos, team and review photos, downloads, each page's share
  card and the site's default social card.
- **The organization library:** what the whole workspace uses: the workspace logo, logo
  files and icon, brand marks used in emails and at the register, CRM files such as call
  recordings, and anything two or more sites use.

When you are unsure, ask whether a second site or the CRM would ever use the file.

### Move a file to the other library {#move-to-the-other-library}

A file in the wrong library can move without breaking anything that uses it. On a
site's **Media** page:

1. Open the file's details, or select several files.
2. Choose **Move to this site's library** (on the **Organization (shared)** tab) or
   **Move to organization library** (on the **This site** tab).
3. Aglyn checks every page, product and setting that uses the files and says what will
   move. Choose **Move**.

The file keeps its name, folder, alt text, tags and details; a folder with the same name
is made in the other library if there is none. Every place that uses it is updated to its
new address: pages, layouts, reusable components and email templates (every version,
drafts included), content entries, products and their variants, collections and
categories, SEO and share images, the site's settings and forms. The published site is
refreshed, and the old address keeps working, so a page someone has open, an email that
was already sent or a link someone copied still shows the file.

When it is done, Aglyn says how many files moved and how many uses it updated. Files
that could not move stay selected and are named, with the reason.

**Moving to a site's library is refused** for a file that anything outside that site
uses, because a site's library is that site's alone. Aglyn names what uses it: another
site, the workspace's logo or settings, or the CRM. Change those first, or leave the
file in the organization library. **Moving to the organization library is always
allowed**; the file is shared with every site, and you can narrow that with
[Shared with](#who-an-asset-is-shared-with) afterwards.

You need permission to edit both the site and the workspace media library. Files are
moved from a site's **Media** page, which names the site; the workspace **Media** page
has no site to move a file to.

## Organize

- Arrange media in a **folder hierarchy**. Folders appear as **cards in the grid
  (folders first, before files)** as well as in a side rail — open one to browse into it,
  and use the breadcrumb to step back out.
- **Drag and drop to reorganize**: drag a file (or a whole selection) onto a folder to
  move it in, drag a folder onto another to nest it, or drop onto a breadcrumb to move
  items up and out. Nesting depth and name-collision rules are enforced automatically.
- **Move to folder… shows the full path**, not just the folder name — `Blog / Covers`
  and `Press / Covers` are two different destinations and the menu says so. The same
  paths appear in the detail drawer's **Folder** field.
- **Big moves are safe to interrupt.** Moving a large selection relocates the stored
  objects one at a time, so the library keeps working through it and tells you how far
  it has got. If it cannot finish everything, it reports the real split — *Moved 7 of
  19 — 12 could not be moved* — and **leaves the files that did not move selected**, so
  clicking Move again picks up exactly where it stopped. Nothing is lost either way: a
  file is only ever in one folder, its URL keeps working, and a repeat move of a file
  that already arrived does nothing.
- **Filter, search and sort** through the same toolbar as every other list in the
  console, in either of two views — see [Filter and search](#filter-and-search) and
  [Grid and List views](#views) below.
- **Search finds a file by the start of any word of its name** — `banner` finds
  `hero-banner_2x.png`, because a file name's words are split at dashes, dots and
  underscores as well as spaces.
  Results come from the whole library, however large, and **✕** (or **Esc**) clears the box.
- Capture and edit **metadata** in a detail drawer — file name, alt text, description,
  [tags](#tags), and your own [custom key/value metadata](#custom-metadata) (mirrored onto
  the delivered object's storage metadata). Bulk-edit tags and folders across a selection.
- See and edit [the details inside the file itself](#file-info) — a photo's caption,
  credit, copyright, keywords and camera, a PDF's title and author, an Office file's
  properties, a video's tags — under **File info** in the same drawer.
- Each card has an **overflow menu** (the ⋮ button that appears on hover) so actions stay
  tidy. What it offers depends on the file:
  - **Copy URL** — public files only. **Copy temporary link** replaces it on a private
    file, because a private file has no permanent URL to copy.
  - **Make private** / **Publish file** — only in the organization library, and only for
    members with organization-wide access who hold the **Edit the workspace media library**
    permission. **Copy temporary link** doesn't ask for that permission, and anyone who can
    see the file can use it, a site collaborator included.
  - **Download file** — always, public or private. See
    [Download the original file](#download-file).
  - **Replace file** — for any file, not only images. The new file has to be the same
    kind as the one it replaces (a picture for a picture, a video for a video, a
    document for a document), because every page that uses it keeps the same link.
  - **Details** and **Delete**.
- Changing a library takes a permission: **Edit the workspace media library** in the
  organization library, which workspace owners, admins and editors hold by default, and
  **Edit site content** in a site's own library, which its admins, editors and authors hold
  by default. That covers uploading, new folders, replacing a file, editing an image,
  renaming, moving, tagging and deleting, the details inside a file under **File info**, and
  **Find where this is used**. Without it those controls are switched off, each naming the
  permission, and you can still open a file's details and download it.

  **Copy URL** gives you a full absolute URL on the site's own domain, ready to paste
  anywhere — including outside Aglyn. The whole menu is hidden when the library opens as
  a **picker** (choosing an image for a page, a logo or a favicon): a picker is for
  choosing, not for editing.
- See **per-asset usage**: delivery counters load automatically, and a **Used on**
  audit runs on demand — click **Find where this is used** to list everything that
  references the asset, each a link that opens it. The audit covers **pages, layouts,
  reusable components, emails, site settings** (logo, favicon, social image),
  **content entries**, and **plugin content** — products and their variants, product
  categories, events, bookable services, member posts and the rest. It reads every
  version of a page, not just the published one, so an image held only by a draft
  still shows up.

  Two things it deliberately does **not** check, and it says so under the result:
  **order history, form submissions and the activity log**. Those record a past use
  — an order keeps a copy of the product photo as it was when it sold — so deleting
  the file changes nothing about them.

  If the audit cannot finish, it tells you that instead of showing an empty list.
  **"We could not check everywhere"** is not the same answer as **"nothing uses
  this"**, and only the second one is safe to delete on.
- **Delete from the detail drawer too**, right under the usage audit — so you can run
  **Find where this is used**, read the answer, and act on it without leaving the file.
  The confirmation opens immediately and fills the usage warning in as the scan lands,
  and the message afterwards names the file (or counts and names them, for a selection).
- **Undo a delete.** The message that confirms a delete carries an **Undo** button, and
  pressing it puts the file back exactly as it was — same link, same folder, same tags,
  alt text and sharing, and any site that was using it starts rendering it again. It
  works for a whole selection too, so a bulk delete is one button to reverse.

  Undo lives on that message and nowhere else. Once it goes, the file is gone from the
  library for good, so read the message before dismissing it. Very occasionally Undo
  will decline — if putting the file back would push you past your plan's storage limit,
  it says so and leaves the button where it is, so you can free up space and press it
  again.
- **Select a range with ⇧-click**: click one card, then hold **⇧** and click another —
  every card between the two is selected, in the order they are on screen. Works on the
  card itself and on its checkbox, and un-selects a whole range the same way.
- **Deleting keeps your place.** However many times you clicked **Load more**, the files
  you deleted disappear and everything else stays exactly where it was — so a long
  clear-out is one pass, not one pass per file.

### Ask Aglyn AI {#ask-aglyn-ai}

You can ask [Aglyn Assist](../../ai/assist-builds.md) to organize files already in this
site's library, such as *put kiln.jpg and wheel.jpg in a Studio folder*, *tag kiln.jpg
portfolio*, *rename IMG_4021.jpg to Kiln at night.jpg* or *write the missing alt text from
the captions*. The plan card lists the change, and **Confirm plan** saves it.

- Name each file as the library shows it, by its file name. Two files with one name are
  not guessed between.
- A folder that is not there yet is made, as **New folder** makes it, up to five levels
  deep. Files are filed the way the details drawer files them, and every file keeps its
  link.
- Tags are added and removed as the details drawer saves them: lower case, at most 20 a
  file.
- Alt text is written for one image you describe, or from the description or caption the
  library already has for an image with none. An image with nothing to go on is named on
  the card, so you can say what it shows. Pages that already place an image keep their own
  alt text; images placed from then on take the new one.
- It changes this site's library only, never the organization library, and it never
  uploads, copies, replaces, deletes or shares a file.
- It needs the **Edit site content** permission on the site, which its admins, editors and
  authors hold by default, works as soon as it is saved, and costs no AI credits.

### Filter and search {#filter-and-search}

The library filters like every list in the console: **Filters** in its toolbar
adds a filter, each filter in force shows as a chip above the files, and
**Search** finds files by name. See
[Filter and search a list](../../getting-started/console-tour.md#filter-and-search) for
how the panel and the chips work everywhere.

**Every filter and the search look through the whole library**, not just the files on
screen: a file that matches is found however far down the library it is, and
**Load more** only ever brings more matches.

**What you can filter by** — every field is one the library stores for each file:

- **Type:** *is* or *is any of* Images, Video, PDF, or Other documents (ZIP, Word,
  Excel, PowerPoint, CSV, text, Markdown and JSON).
- **Tags:** is, or is any of, the [tags](#tags) the library has shown you.
- **Uploaded:** *is* a day, *is after*, *is on or after*, *is before* or *is on or
  before* one.
- **Size (MB):** `>`, `>=`, `<` or `<=` a size in megabytes.
- **Uploaded by:** *is* or *is any of* — a teammate, or **API key** for a file an
  integration uploaded over the [API](/api/resources/media).
- **Alt text:** **Missing** or **Set**. **Alt text is Missing** is the quick way to find
  the images a screen reader cannot describe yet.
- **Orientation:** *is* or *is any of* Landscape, Portrait or Square, from the dimensions
  measured when the file was uploaded — an image's own, or a video's frame.
- **Name:** *starts with*.

**Folders** stay in the rail, and so do the breadcrumbs: open a folder to see what is
in it, and tick **Include subfolders** beside the breadcrumbs to see every file in the
folders under it too. A folder with a great many subfolders is read on its own, and the
library says so.

**Search** looks for one word at a time: `hero banner` searches for `hero`, and the
library says so. Words are matched from their start, so `ban` finds `banner` and `nner`
does not. For a collaborator whose access is limited to some sites, search in the
organization library finds files whose **name starts with** what you type instead, and
the library says that too.

**Filters on different fields add up**: a file shows when it matches all of them. A few
combinations cannot be looked up together, and when you set one the library does not
guess — it names the filter it set aside and why, above the files:

- **One range at a time.** **Uploaded**, **Size (MB)** and **Name starts with** each
  look up a range, and one range can apply at a time. A range also orders the files by
  what it ranges over — an **Uploaded** filter sorts them by date, **Size** largest
  first, **Name** by name — and the library says when it has changed the order you
  picked. For a collaborator limited to some sites, a search is itself a name range, so
  an **Uploaded** or **Size** filter gives way to it.
- **Tags beside search.** A **Tags** filter and a search cannot be looked up together:
  clear one to use the other.
- **At most 30 choices at once.** The values picked in every *is any of*, multiplied
  together — and by the folders searched when **Include subfolders** is on — can come
  to at most 30.
- **Tags for a collaborator limited to some sites** is not offered: the lookup that
  shows them only the files they may see is the one of that kind a search can make.

Your own [custom metadata](#custom-metadata), the alt text's words, the description and
the folder name are not filters or search terms: they are shown and edited in each
file's **Details**.

### Grid and List views {#views}

The buttons at the top right of the library switch between two views of the same
files. Both use the same filters, chips, search, sort and selection, and the library
remembers the view you chose — on every library you open and on every device you
sign in on.

- **Grid** shows thumbnails, with the current folder's subfolders as cards before
  the files (not while a search is typed). The **Sort** control beside the toolbar
  orders them Newest, Oldest, Name or Largest. The toolbar has **Filters** and
  **Search**, but no **Columns** or **Export** — those belong to the table.
- **List** is a table of files only — folders stay in the rail and the breadcrumbs: a
  thumbnail, the name, type, size, dimensions (and a video's length), tags, folder,
  upload date and who uploaded it, and an **Actions** menu (⋮) with the card's own
  actions. Three headers sort, each only the way the library can look it up:
  **Name** A to Z, **Size** largest first, and **Uploaded** newest or oldest first;
  the other headers don't sort. Tick rows to select them for the bulk actions, click a
  row to open its details, and drag a row by its name onto a folder in the rail to
  move it. The toolbar's **Columns** hides columns, and **Export** downloads the rows
  the table has loaded — press **Load more** first to include more.

![The media library's List view: a table of files with a thumbnail, name, type, size, dimensions, tags, folder, upload date and uploader, under the Columns, Filters, Export and Search toolbar](/img/media/media-list-view.png)

Where a file is used is not a column: finding that means checking every page,
layout, component and email, so it runs on demand from the file's details — see
**Find where this is used** above.

A picker that only takes one kind of file — a video field, say — shows a
**Type is Video** chip you cannot remove, and offers no other type.

### Tags {#tags}

Open a file's **Details** drawer and look under **Tags**. Existing tags are **chips**:
click the ✕ on one to remove it. Below them is an **Add a tag** field, with the helper
text **Press Enter to add**. A file with no tags yet reads **No tags yet**.

The typed tag is folded in when you press **Enter** — and also when you **click away
from the field**, which is the case worth knowing: the commonest way to lose a tag is to
type it and press **Save** without pressing Enter first, and here that still saves the
tag. Nothing is stored until you press **Save** in the drawer, so a chip you removed by
mistake comes back if you press **Cancel** instead.

A tag is tidied **as you add it**, not quietly at save time:

- surrounding blanks are trimmed, and a blank entry is dropped;
- it is **lower-cased**, so `Hero` and `hero` are the same tag;
- a tag already on the file is not added twice — re-adding one looks like nothing
  happened, because it is nothing.

That matters for finding things again. The library's **Tags** filter matches the
**stored** tag, so a tag that carried a trailing space used to become a
tag no chip could ever match — a file you tagged and then could not find by that tag.
Normalizing at entry is what makes the chip you see and the tag that gets stored the
same thing. The exact caps are in
[Tag limits](#tag-limits).

### Custom metadata {#custom-metadata}

Under **Custom metadata** in the **Details** drawer, **Add field** gives you a key and a
value — a campaign code, a license number, whatever your team files things by.
Removing a field or renaming its key and pressing **Save** takes the old one off the
file for good; it does not come back the next time the drawer opens.

Custom metadata belongs to Aglyn, not to the file: it is never written into the file's
bytes, so a download does not carry it. For details that should travel with the file,
use [File info](#file-info).

### Details inside the file {#file-info}

Most files carry details of their own, written by the camera, the editing app or whoever
prepared them — a photo's caption and copyright, a PDF's title and author. **File info**,
near the bottom of the **Details** drawer, shows them next to what Aglyn itself measured
(type, size, dimensions, running time, when it was uploaded and last changed).

The first time you open a file that was uploaded before this existed, Aglyn reads the
file and keeps what it found, so the next visit is instant. New uploads are read as they
arrive, and so is a replacement: **Replace file** reads the new file, so **File info**
shows its details — a changed caption with its new wording, and nothing the new file
no longer carries.

**What is read:**

| File | Details |
| -- | -- |
| JPEG, PNG, WebP, TIFF | Title, headline, description, keywords, creator, copyright, credit line, source, usage terms, city/state/country, GPS position, date taken, camera, lens, exposure, rating and label — from XMP, IPTC and EXIF, plus PNG text |
| HEIC, AVIF, GIF, SVG | The same where the format carries it |
| PDF | Title, author, subject, keywords, the app it was created with, producer, dates, page count, and any custom document properties |
| Word, Excel, PowerPoint | Title, subject, author, keywords, comments, category, company, dates, and custom properties |
| MP4, MOV, WebM | Title, artist, description, recording date, location, camera and encoder tags |

When a photo holds the same detail in more than one place (a caption in XMP, IPTC *and*
EXIF, say), **File info** shows it once.

**Editing.** Press **Edit** to change a value, clear it, or **Add a field** from the
list of fields that kind of file can hold, then **Save to file**. The change is written
into the file itself — the same link, served to every page that uses it, and included in
every download — without re-encoding it: the picture, the pages and everything else in
the file stay byte-for-byte the same. Where a photo holds a detail in several places,
all of them are updated, so no app is left reading the old value.

- JPEG, PNG, WebP, TIFF, PDF and Word/Excel/PowerPoint files can be edited. Video, HEIC,
  AVIF, GIF and SVG details are read-only.
- **Encrypted or digitally signed PDFs** are read-only — changing a signed PDF would
  break its signature.
- Measured facts (size, dimensions, exposure, page count) cannot be edited, because
  they describe the file rather than annotate it.
- If someone replaced or edited the file since you opened the drawer, saving tells you
  to reopen it instead of writing over their change.

**Remove location.** A photo taken on a phone usually records where it was taken, and
anyone who downloads it from your site can read that. When a photo carries a GPS
position, **Remove location from file** erases it from the file itself. It cannot be put
back afterwards, so Aglyn asks first.

## Upload

- Upload **images**, **PDFs**, **ZIP archives** and **documents** (Word, Excel,
  PowerPoint, CSV, RTF, plain text, Markdown and JSON). Click **Upload media**, or
  **drag files straight from your desktop onto the library** — dropped files land in
  the folder you have open.
- **Video uploads are paused.** New MP4, WebM and QuickTime files are not accepted on
  any plan for now, from the console or the API, and a video's file cannot be
  replaced. Videos already in your library keep playing, and the **Video** element can
  still use them. While the pause lasts, the library shows a **Video uploads paused**
  chip beside **Upload media**.
- Upload **audio** — MP3, M4A, AAC, OGG and WAV — to play your own music with the
  [Music player](../../building-sites/besigner/music-player.md). Each audio upload first
  asks you to confirm you own the audio or have a license to use it on your site; see
  [Your rights to the music](../../building-sites/besigner/music-player.md#rights).
- **Create images with AI.** **Create with AI**, beside **Upload media**, draws an
  illustration, icon, pattern or logo mark as an SVG from a description, or, where photos
  are on, makes a photo, a piece of art such as a watercolor or a 3D render, or a design
  asset such as a banner or a social post graphic, and adds it to the folder you have open
  with alt text. Each picture
  is stored like an upload and costs AI credits — see
  [Create images with AI](../../ai/create-images.md).
- **Web fonts** (WOFF2) are accepted too. The usual way to add one is
  [Upload your own font](../../building-sites/theme-builder/edit-your-theme.md#upload-your-own-font)
  in the theme editor, which checks the font's license, converts a TTF, OTF or WOFF to
  WOFF2 and stores it here.
- Documents and archives are stored and served exactly as you uploaded them — nothing
  is opened, extracted or converted. Macro-enabled Office files (`.docm`, `.xlsm`,
  `.pptm`) are not accepted.
- Rename, **replace the file** behind an asset, and edit images in place. Replace works
  for images, PDFs, archives and documents alike, and for video once video uploads
  resume — it is available from the asset's details drawer and straight from the card's
  overflow menu, and it keeps the asset's link, folder, tags, alt text, custom fields
  and sharing exactly as they were. Swapping one kind of file for another is not
  allowed: upload that as a new file. Cropping, rotating and resizing stay images-only,
  for the obvious reason.

### Photos from a phone {#photo-link}

The quickest way to get a business's own photos into its site is to let them come
straight from the phone that took them. On the site's **Media** page, in the
**This site** tab, choose **Get a photo link**, then **New link**. The dialog shows
a QR code and the link's address, with **Copy** beside it, so you can show the code
to someone in person or send the address in a text or an email.

Whoever opens the link sees **Send photos to** and the site's name, picks photos
from their camera roll, several at a time, and sends them. They do not sign in, and
nothing else on the phone is read. The photos land in this site's library in a
folder named **From the owner**, filed as the business's own photos.

- **A link works for 7 days** and takes up to **40 photos**. You can **revoke** it
  sooner from the same dialog. Its address is shown only once and is not kept, so if
  it is lost, make a new link.
- **Location and camera details are removed.** Every photo arrives upright and no
  wider than 2560 pixels, and the GPS position, camera details and other data inside
  the file are stripped before it is stored. JPEG, PNG and WebP are accepted; an
  iPhone's HEIC photo is converted on the phone where its browser can open it.
- **Who can make a link.** Anyone holding **Edit site content** on the site, which its
  admins, editors and authors hold by default. The organization library has no photo link.
- **Storage counts as usual.** Each photo is stored as if the member who made the
  link had uploaded it, and counts toward your [storage](#storage) like any upload.

**Aglyn AI uses these photos first.** When AI writes a page, during
[Start a new site with AI](../../ai/start-with-ai.md) or when it
[generates pages](../../ai/generate-a-site.md) for a site that already exists, it puts
the photos sent through a photo link in the page's hero, about and gallery pictures
before it looks for stock photos. A product's photo, a person's portrait and
a record's cover still come from stock.

### Stock photos {#stock-photos}

When you need a photo you do not have, search free stock photos from the media
picker. Wherever you choose an image, such as an **Image** element in the Besigner,
open the **Stock photos** tab.

1. Type what the photo should show, such as *coffee shop counter* or *mountain lake*.
   Choose **Any**, **Landscape** or **Portrait** for its shape, then choose **Search**.
2. Click a photo to see it larger, with the photographer's name, the license and its
   size.
3. Choose **Use this image**. Aglyn copies the photo into your media library and
   places that copy, so your page never loads the photo from the stock library.

Good to know:

- **Where it is saved.** A photo you use while editing a site is saved to that site's
  library, at its top level rather than in a folder. When the picker has no site open, it is saved to your
  workspace's shared library, shared as your
  [Default sharing for new media](#default-media-sharing) decides.
- **Each photo is stored once.** Use the same photo again and the copy already in the
  library is placed. It counts toward your [storage](#storage) like an upload.
- **The photographer's credit is kept.** The photo's description reads *Photo by* the
  photographer's name *on Pixabay*, and its details keep the license. The license
  does not require a credit on your page. See
  [The photographer's credit](../../ai/stock-photos.md#the-photographers-credit).
- **Who can use it.** Anyone who can upload to that library.
- **What is sent.** Only the words you type are sent to Pixabay, never your name or
  anything about your site or your visitors.
- **If the tab says to try again,** Pixabay is busy for the moment. Wait a minute and
  search again. If the tab says stock photos are not set up, this Aglyn deployment has
  no stock photo library; upload your own photos instead.
- The tab appears wherever an image can be chosen. A picker for a video, a PDF or
  audio does not show it.

### Size and plan limits

| Upload | Cap | Plan |
| --- | --- | --- |
| Images | 15 MB per file | Every plan |
| PDFs | 25 MB per file | **Pro and above** |
| Documents (Word, Excel, CSV, RTF, text, Markdown, JSON) | 25 MB per file | **Pro and above** |
| Presentations (PowerPoint) | 50 MB per file | **Pro and above** |
| ZIP archives | 50 MB per file | **Pro and above** |
| Web fonts (WOFF2) | 10 MB per file | Every plan |
| Video | 200 MB per file | **Paused** on every plan |

Any file over 3 MB automatically uses **signed-URL uploads**, so big files go straight to
storage without tying up the console. Folders nest up to **5 levels** deep.

:::note Uploads are checked for what they are — but not scanned for malware

Every upload is checked **structurally** before it is stored:

- the bytes have to match the type the file claims to be, so a program renamed
  `invoice.pdf` is refused rather than stored and served from your domain;
- programs and installers are refused under **any** file type or name;
- a Word, Excel or PowerPoint file carrying **macros** is refused, including one
  renamed from `.docm` to `.docx`.

A refused upload names the reason in the message that appears in the library, and
nothing is stored or counted against your storage.

**This is not a virus scan.** These checks establish that a file is the *kind of thing*
it says it is; they do not examine what is inside it. A harmful document that is a
genuine document of its type will be accepted. Treat files you upload as content you
are responsible for, the same as anything else you publish.

:::

:::note SVG uploads are cleaned

An SVG is a document, not just a picture — it can carry scripts, event handlers and
references to other sites. Uploaded SVGs have all of that stripped, and the delivery URL
serves them under a policy that blocks scripting outright. Your marks and logos render
exactly as before; a decorative SVG that relied on embedded script or on pulling an image
from another domain will render without those parts.

:::

### Storage {#storage}

Storage is one allowance for the whole workspace, not a limit on each site: 250 MB on
Free, 2 GB on Starter and 15 GB on Pro (the figures are on
[the pricing page](https://aglyn.com/pricing)). A site you add to your plan adds its
share to the same allowance: 2 GB on Starter, 5 GB on Pro.
Every site's library and the organization's shared library count toward it together,
so room one library isn't using is there for the others.

The library's toolbar says where you stand:

- **Files.** With no folder open, how many files the library holds. With a folder open,
  how many are in that folder and how many are in the library — for example
  *15 files in Project photos · 17 in the library*. Both are totals, not how many
  thumbnails have loaded.
- **Storage.** How much this library holds out of your plan's allowance. When other
  libraries in the workspace hold files too, the line shows this library's share first,
  marked **here**, and then the workspace's total out of the allowance, marked **across
  your workspace** — so one library's size is never read as if it were the whole
  workspace's. A plan with unlimited storage says so instead of showing an allowance.
- **The meter.** A slim bar under the storage line fills as the workspace uses its
  allowance. It turns amber at 80% and red when the allowance is used up, the same as
  the [billing page's meters](../../workspace-and-billing/billing-and-plans/overview.md#usage-meters),
  which show storage alongside everything else.

What happens past the allowance depends on your plan — see
[storage overage](../../workspace-and-billing/billing-and-plans/overview.md#storage-overage).

### Edit images

**Edit image**, in an image's details, opens the editor: rotate left/right, flip
horizontally or vertically, drag a **crop** (pick a **Crop ratio** — 1:1, 4:3, 3:2,
16:9, or Free — first to lock the aspect), and set a **Max width** to downscale.
Finish with **Save as copy** to keep the original, or **Replace original** to update
every place the asset is used at once.

<!-- screenshot: media/image-editor-dialog.png per SCREENSHOT_PLAN.md -->

### Download the original file {#download-file}

**Download file** saves the file itself back to your computer, under the **file name the
library shows** — not the storage object's name. You'll find it in two places:

- in the file's **Details** drawer, beside **Copy URL**;
- in the card's **overflow menu**, without opening the drawer.

It works for **private** files as well as public ones, and that is the point:
**Copy URL** is the wrong tool for a private file (it is hidden there — see
[Private files](#private-files)), so downloading is how you get the bytes of a private
asset out of Aglyn. Behind the scenes the console mints the private file's temporary link
per click and never holds it, which is why there is no link to copy but there is always a
file to save.

Two things you may see:

- The menu item is **absent in the media picker**. Pick the file, then download it from
  the library.
- If your browser blocks the direct save, Aglyn opens the file in a new tab instead and
  says so. You still get the file; it arrives under the server's own name.

## Deliver over CDN

Every plan serves media via a **CDN** with automatic **WebP variants**, so images load fast
and cache well.

Image optimization is automatic, with nothing to set:

- Each image gets WebP copies at a range of widths, and pages ask for the smallest one
  that still fills the space the image is shown in. No copy is ever wider than the image
  you uploaded, and none is kept when it would be larger than the file it stands in for.
- A visitor's browser keeps each image it has loaded, so moving from page to page, or
  coming back another day, shows it straight away. This covers images on your pages and
  product photos in your shop, on product pages and in related products alike. When you
  replace an image, visitors see the new one once the page refreshes, within a day at most.
- Photos are turned upright, and the details inside the file — camera, date and the GPS
  position a phone records — are left out of every copy a visitor receives.
- An image larger than **2560 pixels** on its long edge is delivered at 2560, in its own
  format, so a phone photo pasted into a page does not cost visitors several megabytes.
- A JPEG, PNG or WebP is optimized when you upload it, so your library stores a lighter
  file and your storage goes further: it is turned upright, kept to at most 2560 pixels
  on its long edge, and compressed again in its own format (a PNG without losing a
  single pixel, transparency included). Its title, caption, keywords, creator,
  copyright, credit and camera stay in the file and show in
  [File info](#file-info); its GPS position does not. When compressing again would not
  make the file smaller, it is kept exactly as you uploaded it. GIFs, SVGs, video,
  audio and documents are always kept exactly as uploaded. This is on by default and
  can be turned off — see [Compress images on upload](#compress-images-on-upload).
- **Download file** gives back the file your library stores.
- Images already in your library pick up improvements to this on their own, the first
  time each one is viewed after the change.

Video, audio and documents are sent fresh on every request, so they count toward your
organization's [bandwidth
allowance](../../workspace-and-billing/billing-and-plans/bandwidth.md#how-usage-is-counted)
by the bytes they send — a play, a seek or a download, from your site or from anywhere
else the link is used. Video, audio, file downloads and other media served from our
servers count 1.6× toward bandwidth, because serving them costs more than serving pages.
Public images do not count separately: they are part of what a page weighs, which the
allowance already counts. A private image, which only a signed link opens, counts like a
file. Your own team previewing it in the console does not.

### URLs are stable

A media URL is keyed to the **asset**, not to its bytes or its location. That means the
link you copied stays correct when you:

- **Replace the file** — every page, layout, and content entry that embeds it serves
  the new file immediately, with no re-linking. A replaced video also drops the poster
  frame and any encoded versions of the old footage, so nothing left over is served
  under the new file's link. The file's [details](#file-info) are read from the new
  file, and your [custom fields](#custom-metadata) stay with the asset.
- **Move it between folders** — organizing your library never breaks a live page.

So replacing a logo across a whole site is one upload, not a hunt for every reference.
Links copied before this behavior shipped keep working too.

### Page elements point at the asset, not at a link

When you place an image with **Browse media**, the element records **which asset** you
chose rather than a link to it. You never have to copy or paste a path, and the element
keeps working through folder moves, file replacements, and any future change to how we
deliver media. **Copy URL** is still there for pasting a link somewhere outside Aglyn.

You can also type any external image URL into the field by hand — useful for hotlinking an
image hosted elsewhere. Images placed before this shipped keep rendering exactly as they
did.

### What hotlinking means for your visitors {#hotlinking-and-your-visitors}

Hotlinking is a supported feature and we do not intend to remove it, but it has a
consequence worth knowing before you rely on it: **your visitor's browser fetches that file
from that host directly, and we do not proxy it.** Aglyn never sits in the middle of the
request, so the host you named receives the visitor's IP address, their browser
user-agent and the address of the page they are reading, and it can set its own cookies on
them.

That makes it your choice rather than ours, and it follows that:

- The host is **not** on Aglyn's
  [subprocessor list](https://aglyn.com/legal/subprocessors), and it never will be. That
  list names the parties Aglyn engages to process data. You engaged this one, and only you
  know which sites and pages it is on — so if you hotlink, name those hosts in **your own**
  privacy notice.
- **This field does not check what you type.** An `http://` address ships exactly as
  entered; browsers block it on an `https` page as mixed content, so the image simply fails
  to appear. Paste `https://` links. Some other surfaces do refuse `http://` outright —
  [Trust & security](/trust#hosts-our-customers-choose-which-are-not-on-that-list) lists
  which ones, per surface.
- Uploading the file to your media library instead avoids all of it, and gets you the CDN,
  WebP variants and stable URLs described above.

When a visitor saves a delivered file, it keeps the asset's **original filename and
extension**, even though the URL itself doesn't carry one — the CDN response declares the
name. [Download file](#download-file) in the console arrives under that same name by a
different route: the console names the saved file from the library's own **File name**
field, so renaming a file in the drawer changes what a download is called.

### What the drawer says about delivery {#delivery-line}

Open a file's **Details** drawer and read the line with the small dot next to it. It
describes **this file**, and it says one of exactly three things:

| Line | Dot | What it means |
| --- | --- | --- |
| **Served from storage · no CDN, no variants** | gray | This asset has no CDN path — a plan without the media CDN, or an asset stored before you had it. |
| **CDN · variants 320 / 640 / 1280** | green | On the CDN, with those WebP widths generated for it. The widths listed are the ones this file actually has — a 1600-pixel photo lists the widths up to 1600, not the whole range. |
| **CDN · no responsive variants for this file** | green | On the CDN, serving the original bytes only. |

The third line is **not a fault report**. A file has no variants when there was nothing
to generate — an SVG, a PDF, a video, anything that isn't a raster image — and also when
generation has not run or did not succeed for it. From outside those look identical, so
the drawer says what is true either way: there are none right now. An image that stays
variant-less after a re-upload is worth a support ticket; a logo in SVG is working as
designed.

The line reads the asset, not your plan: a paid plan does not make a line say
`variants 320 / 640 / 1280` for a file that has none.

## Who an asset is shared with

Workspace media is shared across every site by default. The **Shared with** control
narrows that, with the same three choices as datasets:

- **All sites** — every site in the workspace. A new site gets it automatically.
- **Selected sites** — tick the sites that share it, up to 30. A new site doesn't get it
  until you add that site.
- **All sites except…** — tick the sites to leave out. Every other site shares it, and a
  new site gets it automatically. A workspace with one site has nothing to leave out, so
  this choice stays off until you add a second, and at least one site has to stay in.

A site left out can't find the file in its media picker, and its pages stop showing the
file wherever they show it from the media library. A link to the file that was pasted as
text into custom HTML on that site keeps loading: the workspace's media link serves a
file shared with all sites except some to anyone who has it. Narrowing a file names the
sites left out that use it, and says this, before you confirm.

You'll find the control in three places:

- on a single asset, in its details drawer;
- on a **selection** — tick several files and use **Shared with…** in the toolbar;
- on a **folder**, from its ⋮ menu, either on its card in the grid or on its row in the
  folder list beside it (both open the same dialog). It offers to apply the same sharing
  to the files inside it and its subfolders, and names the count, so you know what you're
  about to change.

A folder applies its sharing **when you save it** — files keep their own setting
afterwards, so moving a file into a "Client A" folder later does not re-share it. Narrowing
a file that sites are already using names those sites first and asks you to confirm. The
confirmation opens straight away and says it is checking which sites use the file; **Limit
access** waits until the check answers. In a workspace with more sites than one check reads,
it names what it found and says not every site could be checked. It says usage was not
checked only when the check failed, or when you narrow more than 20 files at once.
Changing sharing takes the **Edit the workspace media library** permission, which workspace
owners, admins and editors hold by default, and access to every site in the workspace:
someone added to particular sites can't change it.

A new folder or file starts shared with **All sites**, so it appears everywhere the moment
you create it — or with the site you were working in, if your workspace has been set to
make new media site-scoped by default. That default is **Default sharing for new media**,
under **Settings** on the workspace's **Media** page, and it changes nothing that already exists. The site you were working in is the one whose **Media** tab you uploaded
on, or the one you were editing when you opened the media picker. A folder or file
created on the workspace **Media** page has no site to limit it to, so it starts on **All
sites** either way. New datasets have a default of their own, **Default sharing for new
datasets** on the organization **Data** page, so files can start on every site while
datasets start on one, or the other way round. If the **Shared with** dialog ever opens
saying the folder or file has never been shared, with no choice picked, it has no sharing
stored at all: it is hidden from every site, and any file inside it turns up under **No
folder** there. Pick a choice and save to fix it.

### Default sharing for new media {#default-media-sharing}

**Default sharing for new media** decides
what a newly uploaded file or new folder is shared with: **All sites**, or only the site
it was created in. To find it, open the workspace's **Media** page and select
**Settings** on the **Library** card. It changes nothing that already exists. Setting it takes the
**Organization settings** permission, which workspace owners and admins hold by default;
without it the control stays off.

### Compress images on upload {#compress-images-on-upload}

**Image compression** has one switch: **Compress images on upload**. To find it, open
the workspace's **Media** page and select **Settings** on the **Library** card.

- **On** (the default): JPEG, PNG and WebP images are resized to at most 2560 pixels on
  their longest side and compressed when they are uploaded. Their title, caption,
  keywords, creator, copyright, credit and camera are kept; their location is removed.
- **Off**: files are stored exactly as uploaded, which uses more storage. A file stored
  this way is still delivered upright, at most 2560 pixels wide and without its location,
  from a copy made for visitors.

It only affects images uploaded from now on, from any site's library, the workspace
library, the media picker, the API and the AI.

Someone with the **Upload images without compression** permission also sees a
**Compress images** switch beside **Upload media** in every library and in the media
picker. It starts from the workspace setting and changes only the uploads and
replacements they make from that screen, so they can add one batch uncompressed without
changing the setting. Without the permission there is no switch, and their uploads
follow the workspace setting.

Changing the workspace setting takes both **Organization settings** and **Upload images
without compression**. Workspace owners and admins hold both by default; a custom role or
a person's own permissions can grant or remove **Upload images without compression**
([custom roles](../../workspace-and-billing/teams-and-roles/custom-roles.md#workspace-permissions)).

In the media picker's **Organization (shared)** tab, a site sees only the assets it may
use. An agency's internal artwork stays out of the client sites' pickers entirely.

:::warning Sharing controls discovery, not secrecy
Sharing decides which sites may **find and use** an asset, and stops the CDN serving a
restricted asset to a site it isn't shared with. It does **not** make the bytes secret:
anyone holding a delivered media URL can still fetch it, because that URL is public and
cacheable by design — that is what makes the CDN fast.

Treat an ordinary media URL as a shareable link. For files that must never be fetchable by
someone who simply has the URL, mark them **Private** — see below.
:::

## Private files

**Private** is a separate switch from sharing, and it answers a different question:

|  | Question it answers |
| -- | -- |
| **Shared with** | Which of your sites may *use* this file? |
| **Private** | May anyone *fetch* these bytes at all? |

A private file:

- has **no public URL** — the normal media link does not exist for it, and **Copy URL is
  hidden** on it in both the card menu and the drawer,
- **loses any public URL it already had.** Turning Private on revokes the file's public
  address at the moment you confirm it, so a link you copied and sent last month stops
  working too. That is the part people expect and the part that is easy to get wrong:
  a switch that only stopped *new* links would leave the one already in circulation
  serving the file forever,
- **cannot be placed on a page**; the picker refuses it and says why. The one place a
  private file can be added is a product's
  [members videos and digital downloads](#members-videos-are-private),
- is viewable and downloadable in the console by people who can already see it, through a
  **temporary link that stops working after about fifteen minutes**.

Two menu items do that last part, and they are not interchangeable:

- **Copy temporary link** (organization library, anyone who can see the file) puts a
  fifteen-minute link on your clipboard — for handing to one person, once, now. Nothing
  in Aglyn renews it, so it is a trap in a document or a page: what you paste stops
  working while the page still looks fine.
- **[Download file](#download-file)** saves the bytes. Aglyn mints a fresh link for that
  click, so the expiry never reaches you.

**Copy URL** being hidden rather than disabled is deliberate: there is no permanent
address to hand over, and a copied link that 404s is worse than no button.

That expiry is the point. A normal media URL, once shared, works forever and there's no way
to take it back. A private file's link dies on its own, so a link pasted somewhere it
shouldn't have been is a short problem instead of a permanent one.

Use Private for things that aren't website assets: a signed contract, unreleased artwork,
an embargoed announcement, anything with personal data in it. Don't use it to keep an image
off one particular site — that's what sharing is for, and marking it private will just stop
the image working everywhere.

To publish a private file later, turn Private off. It gets a normal URL from that moment
on — a **new** one. The address it had before you made it private stays dead, so anything
still pointing at the old link needs the new one.

One thing none of this reaches: **bytes somebody already downloaded.** Revoking an address
stops the file being fetched again; it cannot recall a copy that is already on someone's
disk, in a browser cache or in a web archive. Nothing anyone sells can, and a product that
implied otherwise would be the more dangerous thing to trust.

### Members videos are private files {#members-videos-are-private}

A video you add to a product as a **members video** is a private file, because a private
file is the only kind whose links can expire:

- **Adding a video makes it private.** If the file is public, Aglyn asks first and lists
  anywhere else it is used, such as a trailer on a public page. Making it private stops it
  showing there, and any public link to it that was already shared stops working.
- **Buyers get links that expire.** When a buyer presses play, the store checks the purchase
  and gives the player a link that works for **four hours**. If a long sitting outlives the
  link, the player asks for a new one, which checks the purchase again, and carries on from
  the same second. A buyer who has lost access sees the sign-in prompt instead.
- **A public members video does not play.** If the file is public, because it was published
  again or added some other way, buyers cannot play it. The product editor marks it
  **Public** and offers **Make private**.
- **A file a product still sells cannot be published.** **Publish file** refuses while any
  product lists the file as a members video or a digital download, and names the product.
  Remove the file from the product first.

A members video added as a link to another site is served by that site, so Aglyn cannot make
its links expire. The product editor marks it **Hosted elsewhere**.

Files a product sells as **digital downloads** work the same way. Adding one makes it private
after the same check, and the download link in a buyer's receipt hands over a link to the file
that works for **one hour**. A file that is still public is refused rather than handed out,
and a refused download does not count against that file's download limit.

## Approved image hosts {#approved-image-hosts}

Most images on your site are ones you uploaded here, and those always work. But you can
also point a block at an image that lives somewhere else by pasting its URL — a photo on
your own CDN, say, or an image your supplier hosts.

Those are worth being deliberate about, for a reason that is easy to miss: when a visitor
opens a page with an external image on it, **their browser fetches that image directly
from the other site.** So that site sees your visitor's IP address and which page they
were on, whether or not you have any relationship with them. It is a real disclosure, and
it is one you are making on your visitors' behalf.

So your site keeps a list of the external hosts it is allowed to load images from, under
**Admin → Security → Approved image hosts**. Add a host and images from it load
normally. Leave it off the list and browsers refuse it.

You do not have to think about this for anything you upload — your own media is always
allowed, and so is your site's own address.

### Adding a host {#adding-an-approved-image-host}

Enter the host on its own, with no `https://` and no path:

- `cdn.example.com` allows exactly that host.
- `*.example.com` allows every subdomain of it, which is what most image CDNs need
  because they give each account its own.

If you paste a URL into an image block for a host you have not approved, the editor tells
you so while you are editing, rather than letting you publish a page whose image is blank
for everyone but you. The warning names the host, so approving it is a copy and paste.

### When an image does not appear {#approved-image-host-troubleshooting}

If an image shows in the editor but not on the published page, an unapproved host is the
first thing to check. Open the page, right-click the missing image, and the browser
console will name the host it refused.

### The other approved lists {#other-approved-hosts}

**Admin → Security** keeps the same kind of list for everything else a page can pull in
from another site. Each works like image hosts — enter `cdn.example.com` or
`*.example.com`, and anything from a host that is not listed is refused — and each
leaves what your own site serves untouched.

#### Approved media hosts {#approved-media-hosts}

Add a host to **Approved media hosts** when a page plays video or audio from a URL on
another site. Files you upload always play; this list is only for media you point at by
URL, and every host on it can see the IP address of each visitor whose browser fetches
from it.

#### Approved font hosts {#approved-font-hosts}

Add a host to **Approved font hosts** when your pages load a web font served by another
site, such as `fonts.gstatic.com`. Fonts you upload always work — and the theme's Google
fonts are served from your own site — so a self-hosted font is the private option: a font
host sees each visitor's IP address.

#### Approved form destinations {#approved-form-destinations}

Add a host to **Approved form destinations** only when a form on your site posts to
another service. Forms handled by your own site always work; an approved destination
receives whatever the visitor typed, directly, so list it only if you mean it to get
submissions.

#### Approved embeds {#approved-embeds}

Add a host to **Approved embeds** to let your pages show another site in a frame — a
map, a booking widget, a player the Video elements do not build in. The built-in video
players, plugin embeds and checkout already work without being listed; an embedded page
sees each visitor's IP address and can set its own cookies.

#### Approved connections {#approved-connections}

Add a host to **Approved connections** when something on your pages sends requests to
another service in the background — usually an embedded widget calling its own API,
including one in a Custom HTML block. Your own forms, analytics and checkout already work;
a connection can carry anything the page has, so approve only hosts you mean to send data
to.

## Reference {#reference}

The details behind the sections above, for anyone wiring media into their own code.

### Variant widths {#variant-widths}

Aglyn generates WebP variants at **160**, **320**, **480**, **640**, **768**, **960**,
**1280**, **1600**, **1920** and **2560** pixels wide when an image is uploaded, up to the
image's own width. That is the whole set — there is no arbitrary resizing service behind
the CDN URL.

Add `?w=` to a CDN URL to ask for one: `…/api/media/cdn/org:{orgId}/{mediaId}?w=640`. A
width the asset does not have is not an error and not a resize — the URL's plain answer
is served instead, so a `?w=200` request answers with the full-size image. Check the
drawer's [delivery line](#delivery-line) to see which widths a given file has.

The plain URL, with no `?w=`, serves the image itself. An image uploaded since originals
are optimized at upload is already upright, at most 2560 pixels on its long edge and free
of its GPS position, so that is what is served. An older JPEG, PNG or WebP — or one that
compressing again could not make smaller — that is larger than 2560 pixels on its long
edge, carries details such as a GPS position, or relies on a camera's rotation flag is
served as a copy in the same format: upright, at most 2560 pixels on the long edge, with
the details removed. Only the stored file counts toward your storage; the copies are
rebuilt from it whenever needed.

`?download=1` on the same URL makes the response save rather than open in a tab, and it
always serves the stored file. Both parameters are read after
every access check, so neither widens what is served, and both are part of the cache
key, so they cannot bleed into each other.

### How long a media URL is cached {#media-cache}

The ordinary URL — the one **Copy URL** gives you — is revalidated: a browser keeps it for
60 seconds and the CDN edge for an hour, so a **Replace** reaches every copy of it
within that time.

A published page asks for its images by a **versioned** URL instead, the same address
with `?v=` and a version that changes whenever the file is replaced (or its smaller
widths are regenerated). While the version is the current one, the response may be kept
for a year by the visitor's browser, so a returning visitor loads the page's images
from their own disk. The page names the new version the next time it is built after a
replace; an old version still in someone's copy of the page is answered with the
current file under the ordinary 60-second rule, never with a year of the old one.

### Tag limits {#tag-limits}

Tags are stored lower-cased and de-duplicated. A tag longer than **40 characters** is
dropped, and a file keeps at most **20 tags** — entries past the twentieth are dropped
rather than replacing an earlier one.

### Over the API

The REST API lists and reads media — file names, sizes, dimensions, tags, folders, both
URL forms, your [custom fields](#custom-metadata) and the [details inside each
file](#file-info) — and uploads new files. The same fields come back through Aglyn's MCP
server. See [the Media API resource](/api/resources/media), including
[what it does not return](/api/resources/media#no-variants).

## Components

- **Image** — place and bind images from the library.
- **Video** — embed a video that is already in your library.
- **Favicon picker** — choose the site favicon from your media.
- **App icon picker** — choose the square mark your site installs with.

Everywhere you pick media — the Image and Video components, the logo, favicon and app
icon pickers, and the organization logo field — the **same media picker** opens, with **This site** and
**Organization (shared)** tabs so you can pull from either library without leaving the
dialog. Wherever an image can be chosen, it also has a
[Stock photos](#stock-photos) tab for finding a free photo.

## Related

- [Bindings](../../building-sites/bindings/overview.md)
- [SEO toolkit](../../building-sites/seo/overview.md) (Open Graph & Twitter images)
- [Media API resource](/api/resources/media) — reading the library from your own code
