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

import { catchError, type MonoTypeOperatorFunction, throwError } from 'rxjs';

/**
 * move_and_update answers HTTP 403 with ApiResponse.UNAUTHORIZED (code 2001, message "Unauthorized").
 * The denied action stays on the server exception and is not in the body, so content_move and content_write
 * look the same to the form.
 */
export function isForbiddenAjaxError(error: unknown): boolean {
	if (typeof error !== 'object' || error === null) {
		return false;
	}
	const ajaxError = error as { name?: string; status?: number };
	return ajaxError.name === 'AjaxError' && ajaxError.status === 403;
}

/** A 403 from move_and_update. `originalError` is the error the request failed with. */
export class MoveAndUpdateForbiddenError extends Error {
	readonly originalError: unknown;

	constructor(originalError: unknown) {
		super('move_and_update was forbidden');
		this.name = 'MoveAndUpdateForbiddenError';
		this.originalError = originalError;
	}
}

/**
 * Marks a 403 from the move request only. Fetching or cancelling the affected packages runs on the same chain,
 * and a 403 there must keep its own message. Any other error passes through unchanged.
 */
export function tagMoveAndUpdateForbidden<T>(): MonoTypeOperatorFunction<T> {
	return catchError((error: unknown) =>
		throwError(() => (isForbiddenAjaxError(error) ? new MoveAndUpdateForbiddenError(error) : error))
	);
}

export function isMoveAndUpdateForbidden(error: unknown): error is MoveAndUpdateForbiddenError {
	return error instanceof MoveAndUpdateForbiddenError;
}
