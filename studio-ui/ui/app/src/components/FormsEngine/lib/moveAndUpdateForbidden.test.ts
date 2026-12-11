/*
 * Copyright (C) 2007-2026 Crafter Software Corporation. All Rights Reserved.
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

/**
 * Covers which save errors get the rename/move denial message. The save chain fetches and cancels the affected
 * packages before the move. A 403 from those calls keeps its own message. Only a 403 from move_and_update is tagged.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Observable, of, switchMap, throwError } from 'rxjs';
import {
	isForbiddenAjaxError,
	isMoveAndUpdateForbidden,
	MoveAndUpdateForbiddenError,
	tagMoveAndUpdateForbidden
} from './moveAndUpdateForbidden.ts';

function ajaxError(status: number, url: string) {
	return { name: 'AjaxError', status, message: `ajax error ${status}`, request: { url } };
}

// Same shape as saveOrCancel$ in useSaveForm: fetch the packages, cancel them, then run the move.
function saveOrCancel$(cancel$: Observable<unknown>, move$: Observable<unknown>) {
	const saveOrMoveService$ = move$.pipe(tagMoveAndUpdateForbidden());
	return of([{ id: 1 }]).pipe(switchMap(() => cancel$.pipe(switchMap(() => saveOrMoveService$))));
}

function errorOf(source$: Observable<unknown>): Promise<unknown> {
	return new Promise((resolve, reject) => {
		source$.subscribe({ next: () => reject(new Error('expected an error')), error: resolve });
	});
}

describe('moveAndUpdateForbidden', () => {
	it('tags a 403 from move_and_update and keeps the original error', async () => {
		const original = ajaxError(403, '/studio/api/2/content/site/move_and_update');
		const error = await errorOf(
			saveOrCancel$(
				of(true),
				throwError(() => original)
			)
		);
		assert.equal(isMoveAndUpdateForbidden(error), true);
		assert.ok(error instanceof MoveAndUpdateForbiddenError);
		assert.equal((error as MoveAndUpdateForbiddenError).originalError, original);
	});

	it('does not tag a 403 from cancelling packages', async () => {
		const original = ajaxError(403, '/studio/api/2/workflow/package/cancel');
		let moveCalled = false;
		const move$ = new Observable((subscriber) => {
			moveCalled = true;
			subscriber.next({});
			subscriber.complete();
		});
		const error = await errorOf(
			saveOrCancel$(
				throwError(() => original),
				move$
			)
		);
		assert.equal(isMoveAndUpdateForbidden(error), false);
		assert.equal(error, original);
		assert.equal(moveCalled, false);
	});

	it('leaves other move_and_update errors unchanged', async () => {
		const original = ajaxError(500, '/studio/api/2/content/site/move_and_update');
		const error = await errorOf(
			saveOrCancel$(
				of(true),
				throwError(() => original)
			)
		);
		assert.equal(isMoveAndUpdateForbidden(error), false);
		assert.equal(error, original);
	});

	it('matches only an AjaxError with status 403', () => {
		assert.equal(isForbiddenAjaxError(ajaxError(403, '/x')), true);
		assert.equal(isForbiddenAjaxError(ajaxError(401, '/x')), false);
		assert.equal(isForbiddenAjaxError({ name: 'Error', status: 403 }), false);
		assert.equal(isForbiddenAjaxError(null), false);
		assert.equal(isForbiddenAjaxError('403'), false);
	});
});
