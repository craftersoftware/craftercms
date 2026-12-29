/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3 as published by
 * the Free Software Foundation.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

import { DrawerProps, Theme } from '@mui/material';
import Drawer from '@mui/material/Drawer';
import React, { useCallback, useRef, useState } from 'react';
import palette from '../../styles/palette';
import { PartialSxRecord } from '../../models';
import { DrawerClasses } from '@mui/material/Drawer';
import { SxProps } from '@mui/system';
import { SystemStyleObject } from '@mui/system/styleFunctionSx';
import Box from '@mui/material/Box';
import {
	PREVIEW_REFLOW_SHORT_QUERY,
	PREVIEW_TOOLBAR_HEIGHT_FALLBACK,
	PREVIEW_TOOLBAR_HEIGHT_PROPERTY
} from '../Preview/previewReflow';

export type ResizeableDrawerClassKey =
	| 'root'
	| 'drawerBody'
	| 'drawerPaper'
	| 'drawerPaperLeft'
	| 'drawerPaperRight'
	| 'drawerPaperBelowToolbar'
	| 'resizeHandle'
	| 'resizeHandleActive'
	| 'resizeHandleLeft'
	| 'resizeHandleRight'
	| 'resizingOverlay';

interface ResizeableDrawerProps extends DrawerProps {
	open: boolean;
	width: number;
	maxWidth?: number;
	minWidth?: number;
	belowToolbar?: boolean;
	/**
	 * With `belowToolbar`, on a short narrow viewport (the preview toolbar scrolls away there) the open drawer scrolls
	 * with its positioned ancestor, which must be the scrolling shell, instead of staying fixed below the toolbar.
	 */
	scrollsWithShell?: boolean;
	classes?: DrawerProps['classes'] & Partial<Record<ResizeableDrawerClassKey, string>>;
	sxs?: PartialSxRecord<ResizeableDrawerClassKey> & PartialSxRecord<keyof DrawerClasses>;
	onWidthChange?(width: number): void;
	onResizeStart?(): void;
	onResizeStop?(): void;
	/** Landmark exposed by the drawer body while the drawer is open. */
	landmark?: 'nav' | 'complementary';
	landmarkLabel?: string;
}

export function ResizeableDrawer(props: ResizeableDrawerProps) {
	const [resizeActive, setResizeActive] = useState(false);

	const drawerRef = useRef<HTMLDivElement>(undefined);

	const {
		open,
		children,
		width,
		maxWidth = 500,
		minWidth = 240,
		onWidthChange,
		onResizeStart,
		onResizeStop,
		className,
		classes = {},
		slotProps,
		anchor = 'left',
		belowToolbar = false,
		scrollsWithShell = false,
		sxs = {},
		landmark,
		landmarkLabel,
		// Docked sidebars stay persistent. GlobalApp passes temporary below sm so MUI supplies the
		// backdrop, Escape, focus trap and focus return. Callers that omit it are unchanged.
		variant = 'persistent',
		...rest
	} = props;

	const handleMouseMove = useCallback(
		(e) => {
			if (onWidthChange) {
				e.preventDefault();
				let newWidth =
					(anchor === 'left'
						? e.clientX - drawerRef.current.getBoundingClientRect().left
						: window.innerWidth - (e.clientX - drawerRef.current.getBoundingClientRect().left)) + 5;
				newWidth = newWidth < minWidth ? minWidth : newWidth > maxWidth ? maxWidth : newWidth;
				onWidthChange(newWidth);
			}
		},
		[anchor, onWidthChange, maxWidth, minWidth]
	);

	const handleMouseDown = onWidthChange
		? () => {
				setResizeActive(true);
				onResizeStart?.();
				const handleMouseUp = () => {
					setResizeActive(false);
					onResizeStop?.();
					document.removeEventListener('mouseup', handleMouseUp, true);
					document.removeEventListener('mousemove', handleMouseMove, true);
				};
				document.addEventListener('mouseup', handleMouseUp, true);
				document.addEventListener('mousemove', handleMouseMove, true);
			}
		: null;

	const drawerPaperSxProp = [
		{
			bottom: 0,
			overflow: 'hidden',
			maxWidth: '95% !important',
			backgroundColor: (theme) => theme.palette.background.default,
			...sxs?.paper,
			...sxs?.drawerPaper
		},
		belowToolbar && {
			// bottom: 0 (above) and height: auto stretch the paper from this top to the viewport bottom,
			// so a taller toolbar shortens the drawer instead of pushing it past the screen.
			// The fallback keeps other screens on the historical offset when the variable is unset.
			top: `var(${PREVIEW_TOOLBAR_HEIGHT_PROPERTY}, ${PREVIEW_TOOLBAR_HEIGHT_FALLBACK})`,
			height: 'auto',
			zIndex: (theme) => theme.zIndex.appBar - 1,
			...(scrollsWithShell &&
				open && {
					[PREVIEW_REFLOW_SHORT_QUERY]: {
						position: 'absolute',
						bottom: 'auto',
						height: '100vh'
					}
				}),
			...sxs?.drawerPaperBelowToolbar
		},
		onWidthChange &&
			(anchor === 'left'
				? {
						borderRight: 'none',
						...sxs?.drawerPaperLeft
					}
				: {
						borderLeft: 'none',
						...sxs?.drawerPaperRight
					}),
		resizeActive && {
			'&::before': {
				content: '""',
				position: 'fixed',
				top: 0,
				bottom: 0,
				left: 0,
				right: 0,
				...sxs?.resizingOverlay
			}
		}
	];

	const dockedProps = slotProps?.docked;
	const dockedSlotProps: DrawerProps['slotProps']['docked'] =
		typeof dockedProps === 'function'
			? (ownerState) => ({ ...dockedProps(ownerState), inert: !open })
			: { ...dockedProps, inert: !open };

	return (
		<Drawer
			open={open}
			ref={drawerRef}
			anchor={anchor}
			variant={variant}
			className={[className, classes?.root].filter(Boolean).join(' ')}
			sx={{
				flexShrink: 0,
				...sxs?.root
			}}
			slotProps={{
				paper: {
					...(slotProps?.paper ?? {}),
					style: { width },
					className: [classes?.drawerPaper, belowToolbar && classes?.drawerPaperBelowToolbar].filter(Boolean).join(' '),
					sx: drawerPaperSxProp as SxProps<Theme>
				},
				// Slide sets visibility:hidden once the close transition has exited, which
				// drops the controls from the tab order. `inert` covers the transition
				// itself, while the paper is still translated and visible (WCAG 2.4.3 / 1.3.2).
				docked: dockedSlotProps
			}}
			{...rest}
		>
			{onWidthChange && (
				<Box
					onMouseDown={handleMouseDown}
					className={[
						classes?.resizeHandle,
						resizeActive && classes?.resizeHandleActive,
						anchor === 'left' ? classes?.resizeHandleRight : classes?.resizeHandleLeft
					]
						.filter(Boolean)
						.join(' ')}
					sx={{
						width: resizeActive ? '4px' : '2px',
						cursor: 'ew-resize',
						padding: '4px 0 0',
						position: 'absolute',
						top: 0,
						bottom: 0,
						zIndex: 100,
						backgroundColor: (theme) => (resizeActive ? palette.blue.tint : theme.palette.divider),
						transition: 'width 200ms',
						visibility: 'visible',
						'&:hover': {
							width: '4px',
							visibility: 'visible',
							backgroundColor: palette.blue.tint
						},
						...(anchor === 'left'
							? ({ right: 0, ...sxs?.resizeHandleRight } as SystemStyleObject<Theme>)
							: ({ left: 0, ...sxs?.resizeHandleLeft } as SystemStyleObject<Theme>)),
						...(sxs?.resizeHandle as SystemStyleObject<Theme>),
						...(sxs?.resizeHandleActive as SystemStyleObject<Theme>)
					}}
				/>
			)}
			<Box
				component={landmark === 'nav' ? 'nav' : landmark === 'complementary' ? 'aside' : 'section'}
				aria-label={landmarkLabel || undefined}
				className={classes?.drawerBody}
				sx={{
					width: '100%',
					height: '100%',
					overflowY: 'auto',
					...sxs?.drawerBody
				}}
			>
				{children}
			</Box>
		</Drawer>
	);
}

export default ResizeableDrawer;
