# Style starter photos

The photos on the home page each site style starts with (Create site's style
cards, 2026-12-01). Written by
`libs/plugins/ai/scripts/build-site-style-starters.mts` from the style preview
photos (`libs/plugins/ai/scripts/style-preview-photos/`, where each one is
credited) and the starter photos (`/_static/starter/`, credited in the
CREDITS.md there), cropped and resized as the style's page draws them. A file
named `<photo>-<left>-<top>-<width>-<height>.jpg` is that part of that photo.

All are from [Unsplash](https://unsplash.com) under the
[Unsplash License](https://unsplash.com/license): free to use, commercial use
included, no permission or attribution required.

`apps/tenant/public/_static/starter/styles/photos/` and
`apps/console/public/_static/starter/styles/photos/` hold identical copies, so
the same paths draw on the live site and in the Besigner. The script writes
both; never edit one alone.
