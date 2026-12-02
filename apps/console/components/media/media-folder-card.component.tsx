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
'use client'

import type * as Aglyn from '@aglyn/aglyn'
import { BlockedControl } from '@aglyn/shared-ui-jsx/components/blocked-control.component'
import { useDraggable, useDroppable } from '@dnd-kit/core'
import FolderIcon from '@mui/icons-material/Folder'
import MoreVertIcon from '@mui/icons-material/MoreVert'
import {
  Box,
  Card,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material'
import { type MouseEvent, useCallback, useState } from 'react'

/** A folder card's count: `1 item`, `12 items`. */
export function mediaFolderItemsLabel(count: number): string {
  return count === 1 ? '1 item' : `${count} items`
}

export interface MediaFolderCardProps {
  folder: Aglyn.AglynHostMediaFolder
  /**
   * What is directly in this folder: its files and its subfolders, read as
   * items the way Finder counts a folder, so a folder that only holds
   * subfolders is not "0 files".
   */
  count: number
  /** Open (navigate into) the folder. */
  onOpen: () => void
  /** Picker/read-only mode hides folder-management actions. */
  readOnly?: boolean
  onNewSubfolder?: () => void
  onRename?: () => void
  onDelete?: () => void
  /**
   * Open the sharing cascade for this folder (AGL-1045). Omitted for a
   * site's own library (private by construction) and for anyone but an
   * org-wide member, who is the only principal the rules let write a scope.
   */
  onSetScope?: () => void
  /** New subfolder, Rename, Shared with… and Delete stay off while permissions load. */
  writeHeld?: boolean
  /** Why New subfolder, Rename, Shared with… and Delete are switched off for this reader. */
  writeRefusal?: string
  /** Current sharing, rendered under the name when it is restricted. */
  scopeLabel?: string
}

const THUMB_HEIGHT = 116

/**
 * A folder tile for the DAM grid (AGL-818/819). Mirrors MediaAssetCard's
 * shape so folders and files line up in one unified grid — folders render
 * first. The whole tile opens the folder; an overflow menu carries New
 * subfolder / Rename / Delete. It is also a dnd-kit drop target (drag files
 * or folders onto it to reorganize) and draggable (drag it into another
 * folder). Uses `gridfolder:` / `gridfolderdrag:` ids so it never collides
 * with the rail's `folder:` droppables for the same folder.
 */
export function MediaFolderCard(props: MediaFolderCardProps) {
  const {
    folder,
    count,
    onOpen,
    readOnly,
    onNewSubfolder,
    onRename,
    onDelete,
    onSetScope,
    writeHeld,
    writeRefusal,
    scopeLabel,
  } = props
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null)
  const openMenu = (event: MouseEvent<HTMLElement>) => {
    event.stopPropagation()
    setMenuAnchor(event.currentTarget)
  }
  const closeMenu = () => setMenuAnchor(null)
  const runAction = (action?: () => void) => (event: MouseEvent<HTMLElement>) => {
    event.stopPropagation()
    closeMenu()
    action?.()
  }

  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `gridfolder:${folder.$id}`,
    disabled: readOnly,
  })
  const {
    setNodeRef: setDragRef,
    attributes,
    listeners,
    isDragging,
  } = useDraggable({
    id: `gridfolderdrag:${folder.$id}`,
    disabled: readOnly || writeHeld || Boolean(writeRefusal),
  })
  const setCardRef = useCallback(
    (node: HTMLElement | null) => {
      setDropRef(node)
      setDragRef(node)
    },
    [setDropRef, setDragRef],
  )
  const isDropTarget = isOver && !isDragging

  return (
    <Card
      ref={setCardRef}
      variant="outlined"
      onClick={onOpen}
      {...attributes}
      {...listeners}
      sx={{
        opacity: isDragging ? 0.4 : 1,
        position: 'relative',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        cursor: 'pointer',
        transition: (theme) =>
          theme.transitions.create(['box-shadow', 'border-color', 'transform']),
        borderColor: isDropTarget ? 'primary.main' : 'divider',
        transform: isDropTarget ? 'scale(1.02)' : undefined,
        boxShadow: isDropTarget ? 4 : undefined,
        '&:hover': {
          boxShadow: isDropTarget ? 4 : 2,
          borderColor: isDropTarget ? 'primary.main' : 'text.disabled',
        },
        '&:hover .media-card-affordance, &:focus-within .media-card-affordance':
          { opacity: 1 },
      }}
    >
      <Box
        sx={{
          height: THUMB_HEIGHT,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          bgcolor: isDropTarget ? 'primary.main' : 'action.hover',
          color: isDropTarget ? 'primary.contrastText' : 'text.secondary',
          transition: (theme) => theme.transitions.create(['background-color']),
        }}
      >
        <FolderIcon sx={{ fontSize: 56 }} />
      </Box>
      <Stack
        direction="row"
        spacing={0.5}
        sx={{ alignItems: 'flex-start', px: 1, py: 0.75, minWidth: 0 }}
      >
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Tooltip title={folder.name} enterDelay={600}>
            <Typography
              variant="caption"
              noWrap
              component="div"
              sx={{ fontWeight: 600 }}
            >
              {folder.name}
            </Typography>
          </Tooltip>
          <Typography
            variant="caption"
            color="text.secondary"
            noWrap
            component="div"
          >
            {mediaFolderItemsLabel(count)}
          </Typography>
          {scopeLabel ? (
            <Tooltip title={`Shared with ${scopeLabel}`} enterDelay={600}>
              <Typography
                variant="caption"
                color="primary"
                noWrap
                component="div"
              >
                {scopeLabel}
              </Typography>
            </Tooltip>
          ) : null}
        </Box>
        {readOnly ? null : (
          <Tooltip title="Folder actions">
            <IconButton
              className="media-card-affordance"
              size="small"
              aria-label="Folder actions"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={openMenu}
              sx={{
                mt: -0.25,
                mr: -0.5,
                opacity: { xs: 1, md: 0 },
                transition: (theme) => theme.transitions.create('opacity'),
              }}
            >
              <MoreVertIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
      </Stack>

      <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={closeMenu}>
        {onNewSubfolder ? (
          <BlockedControl
            blocked={Boolean(writeRefusal)}
            reason={writeRefusal ?? ''}
            fullWidth
          >
            <MenuItem disabled={writeHeld} onClick={runAction(onNewSubfolder)}>
              {'New subfolder'}
            </MenuItem>
          </BlockedControl>
        ) : null}
        {onRename ? (
          <BlockedControl
            blocked={Boolean(writeRefusal)}
            reason={writeRefusal ?? ''}
            fullWidth
          >
            <MenuItem disabled={writeHeld} onClick={runAction(onRename)}>
              {'Rename'}
            </MenuItem>
          </BlockedControl>
        ) : null}
        {onSetScope ? (
          <BlockedControl
            blocked={Boolean(writeRefusal)}
            reason={writeRefusal ?? ''}
            fullWidth
          >
            <MenuItem disabled={writeHeld} onClick={runAction(onSetScope)}>
              {'Shared with…'}
            </MenuItem>
          </BlockedControl>
        ) : null}
        {onDelete ? (
          <BlockedControl
            blocked={Boolean(writeRefusal)}
            reason={writeRefusal ?? ''}
            fullWidth
          >
            <MenuItem
              disabled={writeHeld}
              onClick={runAction(onDelete)}
              sx={{ color: 'error.main' }}
            >
              {'Delete'}
            </MenuItem>
          </BlockedControl>
        ) : null}
      </Menu>
    </Card>
  )
}
MediaFolderCard.displayName = 'MediaFolderCard'

export default MediaFolderCard
