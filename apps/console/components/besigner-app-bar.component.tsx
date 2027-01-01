/**
 * @license
 * Copyright 2026 Aglyn LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {
  AddControlsComponent,
  DevicePreviewControlsComponent,
  HistoryControlsComponent,
  PanelControlsComponent,
  SchemePreviewControlsComponent,
  useAglynBesignerFlag,
} from '@aglyn/besigner-ui'
import {
  ICON_VARIANT_APP_SETTINGS,
  ICON_VARIANT_CHEVRON_DOWN,
  ICON_VARIANT_MODIFY_SAVE,
  ICON_VARIANT_NEW_TAB,
  ICON_VARIANT_PAGES,
  ICON_VARIANT_SHOW_MORE_VERTICAL,
  ICON_VARIANT_SYMBOL_CONFIRMED,
  ICON_VARIANT_THEME_DARK,
  ICON_VARIANT_THEME_LIGHT,
} from '@aglyn/shared-data-enums'
import { AppLink, MdiIcon } from '@aglyn/shared-ui-jsx'
import {
  Button,
  ButtonGroup,
  type ButtonProps,
  Box,
  Divider,
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Stack,
  Tooltip,
  useMediaQuery,
  useTheme,
} from '@mui/material'
import { forwardRef, type MouseEvent, useState } from 'react'
import SecondaryAppBarComponent, {
  type SecondaryAppBarProps,
} from './secondary-app-bar.component'

/**
 * What publishing changes: the live SITE, or the EMAILS a design sends
 * (AGL-3318). A site email and an email block have no live site, and an
 * author told "the live site is unchanged" about a receipt cannot tell what
 * Save & publish will do to the mail that is going out.
 */
export type PublishTarget = 'site' | 'email'

const SAVE_MENU_COPY: Record<PublishTarget, { draft: string; publish: string }> = {
  site: {
    draft: 'Keeps your work; the live site is unchanged',
    publish: 'Saves, then updates the live site',
  },
  email: {
    draft: 'Keeps your work; your emails are unchanged',
    publish: 'Saves, then your emails send this version',
  },
}

/**
 * Save, with the live outcome one click away (AGL-1152).
 *
 * A split button: the main half saves a draft — the default, and what an
 * author does dozens of times an hour — while the chevron offers `Save &
 * publish` for the moment they actually mean it. The alternative shapes were
 * both worse: one button that always publishes takes away the ability to save
 * work in progress, and a separate Publish item elsewhere in the UI is the
 * thing that made "I saved and nothing happened" possible.
 *
 * Falls back to a PLAIN button when no publish handler is given, so an editor
 * with no publish concept is unchanged rather than growing a dead chevron.
 */
function SaveControl(props: {
  onSave: ButtonProps['onClick']
  onSaveAndPublish?: () => void
  publishBlockedReason?: string
  saveBlockedReason?: string
  saveAvailable?: boolean
  draftSaved?: boolean
  livePublished?: boolean
  publishTarget?: PublishTarget
}) {
  const {
    onSave,
    onSaveAndPublish,
    publishBlockedReason,
    saveBlockedReason,
    saveAvailable,
    draftSaved,
    livePublished,
    publishTarget = 'site',
  } = props
  const copy = SAVE_MENU_COPY[publishTarget]
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null)
  // NEVER DISABLED, however up to date the editor believes it is (AGL-1262),
  // with one exception: `saveBlockedReason` (AGL-4174), where a save would run
  // over a draft that has not loaded yet. It says why and clears by itself.
  // A disabled Save is a dead control: the one time it matters — the editor's
  // idea of "saved" has drifted from the document — the author clicks it,
  // nothing happens, nothing is said, and they close the tab believing the
  // work landed. Clicking always produces an answer, and `handleSave` checks
  // the stored document before agreeing there is nothing to write.
  /*
   * THREE STATES, because two of them were being told the same lie
   * (AGL-1152). "Up to date" described the DRAFT, and an author who had saved
   * a version that was not the live one read it as "everything is current" —
   * which is exactly the belief that made "I saved and my site did not change"
   * possible in the first place.
   *
   * So the button names the next useful action instead of the last completed
   * one:
   *   unsaved work            -> Save draft
   *   saved, but not live     -> Publish        (the thing left to do)
   *   saved and live          -> Up to date     (genuinely nothing left)
   *
   * `livePublished` undefined means the editor has no publish concept at all,
   * and the control collapses to its original two states.
   *
   * SAVED IS NOT ONLY THE DOCUMENT (AGL-3271). On the version a site is
   * serving, Save draft writes the working draft and leaves the version
   * alone on purpose, so `saveAvailable` stays true for as long as the draft
   * is unpublished — and a middle state that can never be reached is one an
   * author never leaves. `draftSaved` is the other way in: the canvas is in
   * the draft, the live site is still behind, and publishing is exactly what
   * is left to do.
   */
  const publishPending =
    (!saveAvailable || Boolean(draftSaved)) &&
    livePublished === false &&
    Boolean(onSaveAndPublish)
  /*
   * "Save draft" ONLY where a draft is a real state. Templates have no
   * versions at all — the document IS the template — so calling their save a
   * draft would invent a distinction the editor does not have, and imply a
   * publish step that does not exist. Those editors keep the plain "Save" they
   * always had.
   *
   * `publishPending` is read FIRST now that it can be true over a dirty
   * canvas: a drafted document has both something to save and something to
   * publish, and publishing does both — `handleSaveAndPublish` saves before
   * it promotes.
   */
  const label = saveBlockedReason
    ? /draft/.test(saveBlockedReason)
      ? 'Loading draft'
      : 'Loading'
    : publishPending
      ? 'Publish'
      : saveAvailable
        ? onSaveAndPublish
          ? 'Save draft'
          : 'Save'
        : 'Up to date'
  const icon = (
    <MdiIcon
      path={
        saveAvailable || publishPending
          ? ICON_VARIANT_MODIFY_SAVE.path
          : ICON_VARIANT_SYMBOL_CONFIRMED.path
      }
    />
  )
  // On a phone the state reads from its icon — the check of a saved draft,
  // the disk of an unsaved one — and the words stay its accessible name and
  // tooltip, which gives the leading tools back the ~75px they scrolled for.
  // Publish keeps its word: it is the one state that asks for a tap.
  const labelSx =
    publishPending || saveBlockedReason
      ? undefined
      : { display: { xs: 'none', sm: 'inline' } }
  const iconOnlySx =
    publishPending || saveBlockedReason
      ? {}
      : { '& .MuiButton-endIcon': { ml: { xs: 0, sm: 1 } } }
  // The primary click follows the label. A button that says Publish and saves
  // a draft is the same misdirection one layer down.
  const primaryClick: ButtonProps['onClick'] = publishPending
    ? () => onSaveAndPublish?.()
    : onSave
  if (!onSaveAndPublish) {
    return (
      <Button
        onClick={primaryClick}
        disabled={Boolean(saveBlockedReason)}
        size="small"
        endIcon={icon}
        aria-label={label}
        title={saveBlockedReason ?? label}
        sx={(theme) => ({
          mr: `${theme.spacing(-1)} !important`,
          flexShrink: 0,
          whiteSpace: 'nowrap',
          ...iconOnlySx,
        })}
      >
        <Box component="span" sx={labelSx}>
          {label}
        </Box>
      </Button>
    )
  }
  return (
    <>
      <ButtonGroup
        size="small"
        variant="outlined"
        sx={(theme) => ({
          mr: `${theme.spacing(-1)} !important`,
          // The group sat as wide as two separate buttons. `ButtonGroup`
          // inserts a divider border between children and each child keeps its
          // own horizontal padding, so the chevron read as a second control
          // with a gap rather than the tail of this one.
          '& .MuiButtonGroup-grouped': { minWidth: 0 },
          // One line however narrow the bar: the state is read at a glance,
          // and a two-line label doubled the toolbar's height on a phone.
          flexShrink: 0,
          whiteSpace: 'nowrap',
          // The divider between halves STAYS now that the group is outlined:
          // it is what makes a split button read as one control with two hit
          // targets rather than a button with a stray glyph after it.
        })}
      >
        <Button
          onClick={primaryClick}
          disabled={Boolean(saveBlockedReason)}
          endIcon={icon}
          aria-label={label}
          title={saveBlockedReason ?? label}
          sx={{ pr: 0.75, ...iconOnlySx }}
        >
          <Box component="span" sx={labelSx}>
            {label}
          </Box>
        </Button>
        <Button
          aria-label="Save options"
          aria-haspopup="menu"
          onClick={(event) => setMenuAnchor(event.currentTarget)}
          // Tight to the label: just the glyph's own width plus a hair.
          sx={{ px: 0, minWidth: 24, '& svg': { fontSize: 20 } }}
        >
          <MdiIcon path={ICON_VARIANT_CHEVRON_DOWN.path} />
        </Button>
      </ButtonGroup>
      <Menu
        anchorEl={menuAnchor}
        open={Boolean(menuAnchor)}
        onClose={() => setMenuAnchor(null)}
      >
        <MenuItem
          disabled={Boolean(saveBlockedReason)}
          onClick={(event) => {
            setMenuAnchor(null)
            onSave?.(event as never)
          }}
        >
          <ListItemText
            primary="Save draft"
            secondary={saveBlockedReason ?? copy.draft}
          />
        </MenuItem>
        <MenuItem
          disabled={Boolean(saveBlockedReason || publishBlockedReason)}
          onClick={() => {
            setMenuAnchor(null)
            onSaveAndPublish()
          }}
        >
          <ListItemText
            primary="Save & publish"
            secondary={
              saveBlockedReason ?? publishBlockedReason ?? copy.publish
            }
          />
        </MenuItem>
      </Menu>
    </>
  )
}
SaveControl.displayName = 'SaveControl'

export interface BesignerAppBarProps extends SecondaryAppBarProps {
  detailsUrl: string
  liveUrl?: string
  /** Opens a team-only page as the team (AGL-4356); `liveUrl` alone for the rest. */
  onLiveClick?: (event?: MouseEvent<any>) => void
  /** Why there is no live URL (AGL-1271) — shown instead of a bare disabled button. */
  liveUnavailableReason?: string
  onSave: ButtonProps['onClick']
  /**
   * Save AND make it live, as one action (AGL-1152).
   *
   * The editor's Save writes a DRAFT — for a component that is the version
   * document, which the tenant does not read — so an author who saved and
   * watched their site not change had done nothing wrong. The old answer was a
   * separate `Publish again` buried in the File menu, which is a second action
   * for what reads as one intent.
   *
   * Draft saving stays for everyone: it is what co-editing and crash recovery
   * are built on, and a version is still the way to work on something without
   * touching the live site. This is only about making the LIVE outcome
   * reachable from the control the author is already using.
   *
   * Omitted where an editor has no publish concept, and the button then
   * renders exactly as it did before — no chevron, no menu.
   */
  onSaveAndPublish?: () => void
  /** Why publishing is unavailable, shown on the disabled menu item. */
  publishBlockedReason?: string
  /**
   * Why saving is closed for now (AGL-4174): the editor is still loading a
   * saved draft, so a save could run over it. Closes every save control and
   * shows the reason, and clears by itself when the draft has loaded.
   */
  saveBlockedReason?: string
  /**
   * Does the LIVE site already serve this version? (AGL-1152)
   *
   * `false` turns the idle button into `Publish` rather than `Up to date` —
   * saving a draft leaves the live site untouched, and calling that state "up
   * to date" is what let an author believe their change had gone out.
   * `undefined` for editors with no publish concept.
   */
  livePublished?: boolean
  onPreview?: ButtonProps['onClick']
  onPropertiesEdit?: ButtonProps['onClick']
  saveAvailable?: boolean
  /**
   * Is the canvas already in the working draft? (AGL-3271)
   *
   * The second way into `Publish`, and the only one the live version has:
   * its Save draft writes the draft document rather than the version, so
   * `saveAvailable` never goes false there and the button used to offer
   * `Save draft` over work that had already saved. Passed by the editors
   * that have a working draft; `undefined` everywhere else leaves the
   * control exactly as it was.
   */
  draftSaved?: boolean
  /**
   * What Save & publish updates, for the save menu's copy (AGL-3318): the
   * live site (the default), or the emails a site email or an email block
   * goes out in.
   */
  publishTarget?: PublishTarget
  /**
   * Who else is in this document (AGL-675). Rendered inside the toolbar
   * rather than beside it: the screen editor passed `<PresenceAvatars />` as
   * a SIBLING of this app bar, so on the first day presence ever produced an
   * entry the avatars turned up as their own block under the toolbar, at the
   * far left. Nobody had seen it because presence had never rendered.
   */
  presence?: JSX.Children
}

/**
 * Everything the narrow toolbar does not keep on the bar, one tap away.
 *
 * The page's Properties, the artboard's color scheme, Live and Preview are
 * each used a few times a session; Add, Undo/Redo, Device, the two panels
 * and Save are used constantly, so those are what stay visible.
 */
function CompactMoreMenu(props: {
  liveUrl?: string
  onLiveClick?: (event?: MouseEvent<any>) => void
  liveUnavailableReason?: string
  onPreview?: ButtonProps['onClick']
  onPropertiesEdit?: ButtonProps['onClick']
}) {
  const { liveUrl, onLiveClick, liveUnavailableReason, onPreview, onPropertiesEdit } = props
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [canvasScheme, setCanvasScheme] = useAglynBesignerFlag('canvasScheme')
  const isDark = canvasScheme === 'dark'
  const close = () => setAnchor(null)
  return (
    <>
      <Tooltip title="More">
        <IconButton
          size="small"
          aria-label="more editor actions"
          aria-haspopup="menu"
          onClick={(event) => setAnchor(event.currentTarget)}
        >
          <MdiIcon fontSize="small" path={ICON_VARIANT_SHOW_MORE_VERTICAL.path} />
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={close}>
        <MenuItem
          disabled={!onPropertiesEdit}
          onClick={(event) => {
            close()
            onPropertiesEdit?.(event as never)
          }}
        >
          <ListItemIcon>
            <MdiIcon fontSize="small" path={ICON_VARIANT_APP_SETTINGS.path} />
          </ListItemIcon>
          <ListItemText primary="Page properties" />
        </MenuItem>
        <MenuItem
          onClick={() => {
            close()
            setCanvasScheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
          }}
        >
          <ListItemIcon>
            <MdiIcon
              fontSize="small"
              path={
                isDark
                  ? ICON_VARIANT_THEME_LIGHT.path
                  : ICON_VARIANT_THEME_DARK.path
              }
            />
          </ListItemIcon>
          <ListItemText
            primary={`Preview ${isDark ? 'light' : 'dark'} scheme`}
          />
        </MenuItem>
        <MenuItem
          component="a"
          href={liveUrl || undefined}
          target="_blank"
          rel="noopener noreferrer"
          disabled={!liveUrl}
          onClick={(event: MouseEvent<any>) => {
            close()
            onLiveClick?.(event)
          }}
        >
          <ListItemIcon>
            <MdiIcon fontSize="small" path={ICON_VARIANT_PAGES.path} />
          </ListItemIcon>
          <ListItemText
            primary="Live"
            secondary={!liveUrl ? liveUnavailableReason : undefined}
          />
        </MenuItem>
        <MenuItem
          disabled={!onPreview}
          onClick={(event) => {
            close()
            onPreview?.(event as never)
          }}
        >
          <ListItemIcon>
            <MdiIcon fontSize="small" path={ICON_VARIANT_NEW_TAB.path} />
          </ListItemIcon>
          <ListItemText primary="Preview" />
        </MenuItem>
      </Menu>
    </>
  )
}
CompactMoreMenu.displayName = 'CompactMoreMenu'

export const BesignerAppBarComponent = forwardRef<any, BesignerAppBarProps>(
  (props, ref) => {
    const {
      liveUrl,
      onLiveClick,
      liveUnavailableReason,
      presence,
      onPreview,
      onPropertiesEdit,
      onSave,
      onSaveAndPublish,
      publishBlockedReason,
      saveBlockedReason,
      draftSaved,
      saveAvailable,
      livePublished,
      publishTarget,
    } = props

    // Below `md` the one-row toolbar of eleven controls would push Save off
    // a phone. The everyday controls stay, scrolling sideways if a phone is
    // narrower still, with Save and More pinned at the end; the rest move
    // into More. Wider screens keep the toolbar exactly as it is.
    const theme = useTheme()
    const compact = useMediaQuery(theme.breakpoints.down('md'))
    const saveControl = (
      <SaveControl
        onSave={onSave}
        onSaveAndPublish={onSaveAndPublish}
        publishBlockedReason={publishBlockedReason}
        saveBlockedReason={saveBlockedReason}
        draftSaved={draftSaved}
        saveAvailable={saveAvailable}
        livePublished={livePublished}
        publishTarget={publishTarget}
      />
    )

    if (compact) {
      return (
        <SecondaryAppBarComponent ref={ref}>
          <Stack
            direction="row"
            spacing={0.5}
            sx={{ alignItems: 'center', flexGrow: 1, minWidth: 0 }}
          >
            <Stack
              direction="row"
              spacing={0.5}
              sx={{
                alignItems: 'center',
                flexGrow: 1,
                minWidth: 0,
                overflowX: 'auto',
                scrollbarWidth: 'none',
                '&::-webkit-scrollbar': { display: 'none' },
                '& > *': { flexShrink: 0 },
              }}
            >
              <AddControlsComponent />
              <HistoryControlsComponent />
              <DevicePreviewControlsComponent iconOnly />
              <PanelControlsComponent compact />
              {presence ? (
                <Box sx={{ display: { xs: 'none', sm: 'flex' } }}>
                  {presence}
                </Box>
              ) : null}
            </Stack>
            {saveControl}
            <Box sx={{ pl: 1 }}>
              <CompactMoreMenu
                liveUrl={liveUrl}
                onLiveClick={onLiveClick}
                liveUnavailableReason={liveUnavailableReason}
                onPreview={onPreview}
                onPropertiesEdit={onPropertiesEdit}
              />
            </Box>
          </Stack>
        </SecondaryAppBarComponent>
      )
    }

    return (
      <SecondaryAppBarComponent
        ref={ref}
        tabBarTitle={
          <Button
            size="small"
            color="primary"
            onClick={onPropertiesEdit}
            endIcon={
              <MdiIcon
                path={ICON_VARIANT_APP_SETTINGS.path}
                fontSize={'small'}
              />
            }
          >
            {'Properties'}
          </Button>
        }
      >
        <Stack
          direction="row"
          spacing={1}
          sx={{
            alignItems: 'center',
            justifyContent: 'space-between',
            flexGrow: 1,
          }}
        >
          <AddControlsComponent />
          {/* The document switcher is NOT here. It belongs to the
              primary app bar — `MainLayout`'s `centerPrefix`, where the
              screen and layout editors have always put it and where every
              other picker in the console lives. The component editor passed
              it into this bar instead, which is how one of the three editors
              ended up with the same control one row lower than the other
              two. The slot is gone rather than left empty, so the wrong bar
              cannot be chosen again. */}
          <HistoryControlsComponent sx={{ flexGrow: 1 }} />
          {/*
           *
           * It also fixes the lopsided spacing he saw. Sitting last, the
           * cluster had the `Divider`'s `ml: spacing(2) !important` on its
           * right and only the Stack's own `spacing={1}` on its left — an
           * enormous right margin and a small left one, neither of them set
           * by the presence component. Ahead of the group it is bounded by
           * that one Stack rule on both sides.
           */}
          {presence}
          <SchemePreviewControlsComponent />
          <DevicePreviewControlsComponent />
          {/*<InteractControlsComponent />*/}
          <PanelControlsComponent />
          <Divider
            orientation="vertical"
            sx={(theme) => ({
              ml: `${theme.spacing(2)} !important`,
              opacity: 0.5,
            })}
            flexItem
          />
          <Tooltip
            title={
              !liveUrl && liveUnavailableReason ? liveUnavailableReason : ''
            }
          >
            {/* span: a disabled control emits no events for the tooltip */}
            <span>
              <AppLink
                componentVariant="button"
                href={liveUrl || ''}
                newTab
                onClick={onLiveClick}
                size="small"
                color="primary"
                disabled={!liveUrl}
                endIcon={<MdiIcon path={ICON_VARIANT_PAGES.path} />}
              >
                {'Live'}
              </AppLink>
            </span>
          </Tooltip>
          {/* Disabled without a handler (AGL-1203): components, layouts and
              templates rendered an enabled Preview button that silently did
              nothing, which reads as a broken feature rather than a missing
              one. All four kinds pass a handler now; this keeps any future
              besigner surface honest. */}
          <Button
            onClick={onPreview}
            disabled={!onPreview}
            size="small"
            color="primary"
            endIcon={<MdiIcon path={ICON_VARIANT_NEW_TAB.path} />}
          >
            {'Preview'}
          </Button>
          {/* Never disabled, however up to date the editor believes it is
              (AGL-1262). A disabled Save is a dead control: the one time it
              matters — the editor's idea of "saved" has drifted from the
              document — the author clicks it, nothing happens, nothing is
              said, and they close the tab believing the work landed. Clicking
              always produces an answer now, and `handleSave` checks the
              stored document before agreeing there is nothing to write. */}
          {saveControl}
        </Stack>
      </SecondaryAppBarComponent>
    )
  },
)
BesignerAppBarComponent.displayName = 'BesignerAppBarComponent'

export default BesignerAppBarComponent
