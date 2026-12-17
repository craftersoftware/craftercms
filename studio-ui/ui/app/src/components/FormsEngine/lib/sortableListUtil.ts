/*
 * Copyright (C) 2007-2024 Crafter Software Corporation. All Rights Reserved.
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

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { defineMessage, useIntl, type MessageValue } from 'react-intl';
import { ListItemButtonProps } from '@mui/material/ListItemButton';

export type KeyDownEvent = Parameters<ListItemButtonProps['onKeyDown']>[0];

export type SortKey = 'e' | 'v' | 'ArrowUp' | 'ArrowRight' | 'ArrowDown' | 'ArrowLeft';
export type SortAction = 'up' | 'right' | 'down' | 'left';

const sortingKeyToActionMap: Record<SortKey, SortAction | 'edit' | 'view'> = {
	e: 'edit',
	v: 'view',
	ArrowUp: 'up',
	ArrowRight: 'right',
	ArrowDown: 'down',
	ArrowLeft: 'left'
};

/** Index the item will occupy, or null when the move would pass an edge. */
export function destinationIndex(
	action: SortAction,
	moveToEdge: boolean,
	index: number,
	length: number
): number | null {
	if (length <= 1) {
		return null;
	}
	const lastIndex = length - 1;
	if (action === 'up' || action === 'left') {
		if (index === 0) {
			return null;
		}
		return moveToEdge ? 0 : index - 1;
	}
	if (index === lastIndex) {
		return null;
	}
	return moveToEdge ? lastIndex : index + 1;
}

export function sortableListKeyDownHandler<T = unknown>(
	event: KeyDownEvent,
	list: T[],
	index: number,
	onChange: (newList: T[]) => void,
	onOpen: (index: number, edit: boolean) => void,
	onMoved?: (nextIndex: number) => void
): void {
	// Leave browser and OS shortcuts alone (Ctrl/Cmd+E, Alt+Arrow, Cmd+Arrow). Shift is move-to-edge, so it stays.
	if (event.ctrlKey || event.metaKey || event.altKey) {
		return;
	}
	const action = sortingKeyToActionMap[event.key];
	if (
		// Not a key we're working with.
		!action ||
		// Only one item.
		list.length <= 1
	) {
		// Do nothing.
		return;
	}
	event.preventDefault();
	event.stopPropagation();
	switch (action) {
		case 'edit':
		case 'view':
			onOpen(index, action === 'edit');
			break;
		default: {
			const next = destinationIndex(action, event.shiftKey, index, list.length);
			if (next == null) {
				return;
			}
			sortableListActionProcessor(action, event.shiftKey, list, index, onChange);
			onMoved?.(next);
		}
	}
}

export function sortableListActionProcessor<T = unknown>(
	action: SortAction,
	moveToEdge: boolean,
	list: T[],
	index: number,
	onChange: (newList: T[]) => void
): void {
	const next = destinationIndex(action, moveToEdge, index, list.length);
	if (next == null) {
		return;
	}
	const item = list[index];
	const newList = list.concat();
	newList.splice(index, 1);
	newList.splice(next, 0, item);
	onChange(newList);
}

const movedMessage = defineMessage<{
	readonly name: MessageValue;
	readonly position: MessageValue;
	readonly total: MessageValue;
}>({ defaultMessage: 'Moved {name} to position {position} of {total}' });

/** Time the live region stays empty before a repeated message is set again, as in FormValidationLiveRegion. */
const REPEAT_ANNOUNCEMENT_DELAY = 40;

/**
 * After a reorder, focus the control that belongs to the moved item. With a `name`, `remember` also sets
 * `announcement`, the text for a polite live region (see ReorderAnnouncement), since the new position is not read
 * otherwise. `announce` writes that same region for a sentence that is not a reorder, such as a move to another
 * field, and it does not move focus. A sentence identical to the previous one (rows named by position, an item
 * listed twice, or the same move repeated) clears the text first and sets it again, because a live region only
 * speaks when its text changes. An empty message clears the region and does not schedule that repeat.
 */
export function useReorderFocus<T>(list: T[]) {
	const { formatMessage } = useIntl();
	const [announcement, setAnnouncement] = useState('');
	const lastAnnouncedRef = useRef('');
	const announceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const rootRef = useRef<HTMLUListElement | null>(null);
	const pendingRef = useRef<{ index: number; control: string } | null>(null);
	useLayoutEffect(() => {
		const pending = pendingRef.current;
		const root = rootRef.current;
		if (!pending || !root) {
			return;
		}
		pendingRef.current = null;
		const controls = [pending.control, 'row', 'down', 'up', 'top', 'bottom'];
		for (const control of controls) {
			const element = root.querySelector<HTMLElement>(
				`[data-reorder-index="${pending.index}"][data-reorder-control="${control}"]`
			);
			if (element && !element.hasAttribute('disabled') && element.getAttribute('aria-disabled') !== 'true') {
				element.focus({ preventScroll: true });
				return;
			}
		}
	}, [list]);
	useEffect(
		() => () => {
			if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
		},
		[]
	);
	const announce = (message: string) => {
		if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
		if (message === lastAnnouncedRef.current) {
			// Empty is already silent. Scheduling the repeat would only set the same blank text.
			if (message === '') return;
			setAnnouncement('');
			announceTimerRef.current = setTimeout(() => setAnnouncement(message), REPEAT_ANNOUNCEMENT_DELAY);
			return;
		}
		lastAnnouncedRef.current = message;
		setAnnouncement(message);
	};
	/** `name` is the moved item's label. Leave it out when nothing moved (a remove). A move keeps the list length. */
	const remember = (index: number, control: string, name?: string) => {
		pendingRef.current = { index, control };
		if (name !== undefined) {
			announce(formatMessage(movedMessage, { name, position: index + 1, total: list.length }));
		}
	};
	return { rootRef, remember, announcement, announce };
}

const occurrenceIds = new WeakMap<object, number>();
// A counter, not render state: the id has to stick to the object across renders.
const occurrenceCounter = { n: 0 };

/**
 * Stable React keys for the current object identities.
 * Reordering moves the same objects, so focus stays on the moved row instead of the index that used to hold it.
 * A repeated reference (the same object twice) gets a suffix so the two rows stay distinct.
 */
export function useOccurrenceKeys<T extends object>(items: readonly T[]): string[] {
	return useMemo(() => {
		const seen = new Map<object, number>();
		return items.map((item) => {
			let id = occurrenceIds.get(item);
			if (id == null) {
				// The id follows the object, not the render. It is assigned once and then only read.
				// eslint-disable-next-line react-hooks/immutability
				occurrenceCounter.n += 1;
				id = occurrenceCounter.n;
				occurrenceIds.set(item, id);
			}
			const duplicateIndex = seen.get(item) ?? 0;
			seen.set(item, duplicateIndex + 1);
			return duplicateIndex === 0 ? `occ-${id}` : `occ-${id}-${duplicateIndex}`;
		});
	}, [items]);
}

/** After the last row is removed, focus the add button, or the field body when that button cannot take focus. */
export function useRestoreFocusWhenEmpty<T>(list: T[]) {
	const addButtonRef = useRef<HTMLButtonElement | null>(null);
	const fallbackRef = useRef<HTMLDivElement | null>(null);
	const pendingRef = useRef(false);
	const focusEmptyField = () => {
		const addButton = addButtonRef.current;
		if (addButton && !addButton.disabled) {
			addButton.focus({ preventScroll: true });
			return;
		}
		// Nothing left can take focus. Park it on the field body (not a tab stop) so the next Tab
		// starts at this field instead of the document.
		fallbackRef.current?.focus({ preventScroll: true });
	};
	useLayoutEffect(() => {
		if (!pendingRef.current) {
			return;
		}
		pendingRef.current = false;
		focusEmptyField();
	}, [list]);
	const rememberEmpty = () => {
		pendingRef.current = true;
	};
	return { addButtonRef, fallbackRef, rememberEmpty, focusEmptyField };
}

export function isTouchDevice() {
	return (
		'ontouchstart' in window || navigator.maxTouchPoints > 0 // || navigator.msMaxTouchPoints > 0
	);
}
