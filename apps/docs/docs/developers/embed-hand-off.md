---
sidebar_position: 6
title: Embed hand-off
description: How a builder or configurator running in a Custom HTML embed hands a finished design to the page, which adds it to the cart and sends a form with its files once the shopper confirms.
---

# Embed hand-off for developers

A **Custom HTML** block in embed mode runs your code in a sandboxed iframe. It
has an opaque origin: no cookies, no storage, and no way to call the site's
routes or touch the page. That stays true with the hand-off on. What the
hand-off adds is one message your code can post to the page. The page checks
it, shows the shopper what will happen in the site's own window, and does it
only after the shopper taps that window's button.

The site's editor turns it on for the block (**Let this embed hand a design
to the page**) and picks the one product it may add and the one form it may
send. See [Custom HTML block](../building-sites/besigner/interactions-and-custom-html.md#custom-html-block).
Ask them for the product's id and the form's id.

## Sending a hand-off

From inside the embed:

```js
window.parent.postMessage(
  {
    aglyn: 'handoff',
    v: 1,
    id: 'design-1042',            // yours; letters, digits, _ . : - (up to 64)
    actions: [
      {
        action: 'form.submit',
        payload: {
          formId: 'FORM_ID',
          fields: { 'Kit #': '1042', Notes: 'Gloss finish' },
          files: { Logos: [logoFile, sponsorFile] }, // File or Blob objects
        },
      },
      {
        action: 'cart.add',
        payload: {
          productId: 'PRODUCT_ID',
          options: { Size: 'M' },          // or variantId: '…'
          quantity: 1,
          choices: { Fit: 'Youth' },       // a list for several: { Extras: ['A', 'B'] }
          writeIns: { 'Kit #': '1042', Name: 'RIVERA', Number: '27', Font: 'Block' },
        },
      },
    ],
  },
  '*',
)
```

The target origin is `'*'` because the page's origin is not visible from a
sandboxed frame. That is safe here: the message carries only what your
shopper designed, and the page acts on it only after the shopper confirms.

The actions run in the order you list them, and the first one that fails
stops the rest. Put `form.submit` first, so a design whose files did not
arrive never reaches the cart.

### `cart.add`

| Field | |
| -- | -- |
| `productId` | Required. Must be the product the block allows. |
| `variantId` | The variant's id. Or use `options` instead. |
| `options` | The variant by its option values, as the shop named them: `{ Size: 'M' }`. Not needed for a product with one variant. |
| `quantity` | 1 to 99. Default 1. |
| `choices` | The product's add-on choices shown on the website, by group name and choice name. |
| `writeIns` | The product's write-ins, by group name. Numbers are taken as text. |

Names are matched without regard to case. Never send a price: the page shows
the store's price, and the store prices the line again when it is added.

### `form.submit`

| Field | |
| -- | -- |
| `formId` | Required. Must be the form the block allows. |
| `fields` | Answers by field name, up to 20, each up to 2,000 characters. |
| `files` | Files by the name of a **File upload** field on the form: one file, or a list. |

Files go through the form's own upload: only to a File upload field of that
name, only of the kinds and up to the number its author set, 25 MB each and
10 in all. SVG files are cleaned before they are kept. A `Blob` with no name
(a canvas export) is named for you, such as `file-1.png`.

## The answer

The page posts one answer back to your frame:

```js
window.addEventListener('message', (event) => {
  const data = event.data
  if (data?.aglyn !== 'handoff-result') return
  if (data.ok) {
    // Done. The shopper sees "Added to your cart" and a Checkout button.
  } else {
    // data.error is one of the codes below.
  }
})
```

```json
{ "aglyn": "handoff-result", "v": 1, "id": "design-1042", "ok": false, "error": "cancelled" }
```

| `error` | Meaning |
| -- | -- |
| `bad-message` | Not a hand-off this version reads: check `aglyn`, `v`, `id` and `actions`. |
| `too-large` | More than 4 actions, more than 10 files, a file over 25 MB, or more than 16,000 characters of text. |
| `not-allowed` | A product or form the block does not allow, or an action whose record the editor did not pick. |
| `unknown-action` | No plugin on this site answers that action. |
| `invalid` | A payload the action could not read, or a choice the product does not have. The shopper is told which. |
| `busy` | A hand-off is already showing, or one came less than a second after the last. |
| `cancelled` | The shopper closed the window. Nothing was added or sent. |
| `failed` | The site refused it or it could not be sent. The shopper is told why. |

The answer never carries anything from the page: no cart, no prices, no
shopper details.

## What is checked

- Only messages from the block's own frame are read. A message from any other
  frame or window is ignored.
- Nothing happens with the switch off, or on the editing canvas and Preview.
- Payloads take only text, numbers, true/false, lists, objects and files,
  no deeper than four levels.
- The sandbox is unchanged: no same-origin, no top navigation, no escaping
  popups.
