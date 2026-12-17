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

import { get, getGlobalHeaders, post, postJSON } from '../utils/ajax';
import { catchError, map, switchMap } from 'rxjs/operators';
import { Observable, of, from } from 'rxjs';
import { User } from '../models/User';
import { AjaxError, AjaxResponse } from 'rxjs/ajax';
import { Credentials } from '../models/Credentials';
import { Api2ResponseFormat, ApiResponse } from '../models/ApiResponse';
import { toQueryString } from '../utils/object';
import { XSRF_TOKEN_HEADER_NAME } from '../utils/workerConstants';

interface FetchSSOLogoutUrlResponse {
	logoutUrl: string;
}

/**
 * @deprecated Please note API deprecation for Crafter v4.0.0+
 **/
export function fetchSSOLogoutURL(): Observable<FetchSSOLogoutUrlResponse> {
	return get<FetchSSOLogoutUrlResponse>('/studio/api/2/users/me/logout/sso/url').pipe(
		map((response) => response?.response)
	);
}

export function login(credentials: Credentials): Observable<boolean> {
	// Regular post works fine, but fetch provides the redirect: 'manual' option which cancels the 302
	// that's useless for when doing the async style login.
	return from(
		fetch('/studio/login', {
			method: 'POST',
			cache: 'no-cache',
			credentials: 'include',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
				...getGlobalHeaders()
			},
			redirect: 'manual',
			body: toQueryString({ username: credentials.username, password: credentials.password }, { prefix: '' })
		})
	).pipe(
		// With Spring 6, the XSRF token cookie is only removed but not written on the login post,
		// so we need to do it "manually" after login by requesting a page that does write it.
		switchMap(() => from(fetch('/studio', { method: 'GET', cache: 'no-cache', credentials: 'include' }))),
		// We can't check if login failed when using redirect: 'manual'. So we call obtainAuthToken to verify the session.
		switchMap(() => obtainAuthToken()),
		map(() => true)
	);
}

export function sendPasswordRecovery(username: string): Observable<ApiResponse> {
	return get(`/studio/api/2/users/forgot_password?username=${username}`).pipe(
		map((response) => response?.response?.response),
		catchError((error: AjaxError) => {
			throw error.response?.response ?? error;
		})
	);
}

export function setPassword(token: string, password: string, confirmation: string = password): Observable<User> {
	return password !== confirmation
		? of('Password and confirmation mismatch').pipe(
				map((msg) => {
					throw new Error(msg);
				})
			)
		: postJSON<Api2ResponseFormat<{ user: User }>>(`/studio/api/2/users/set_password`, {
				token,
				new: password
			}).pipe(
				map(({ response }) => {
					if (response.user == null) {
						throw new Error('Expired or incorrect token');
					}
					return response.user;
				})
			);
}

export function validatePasswordResetToken(token: string): Observable<boolean> {
	return get(`/studio/api/2/users/validate_token?token=${token}`).pipe(
		map(() => true),
		catchError((error) => {
			if (error.status === 401) return of(false);
			else throw new Error(error.response);
		})
	);
}

export type ObtainAuthTokenResponse = {
	expiresAt: number;
	/**
	 * Seconds until `expiresAt`, counted on the server clock. Absent on an older server; callers then fall back to
	 * `expiresAt`.
	 */
	expiresIn?: number;
	token: string;
	/** Earliest time at which the session may expire, absent if there are no time limits shorter than 20 hours. */
	sessionExpiresAt?: number;
	/**
	 * Seconds until `sessionExpiresAt`, counted on the server clock. Absent when there is nothing to warn about, or
	 * on an older server; callers then fall back to `sessionExpiresAt`.
	 */
	sessionExpiresIn?: number;
	/** Whether staying signed in would move the session expiry. */
	canExtendSession?: boolean;
};

/**
 * Gets new tokens. `sessionExpiresAt` is the earliest time at which the session may expire (absent if there are no time
 * limits shorter than 20 hours) and `canExtendSession` tells if staying signed in would move it. `expiresIn` and
 * `sessionExpiresIn` are the seconds remaining on the server clock.
 **/
export function obtainAuthToken(): Observable<ObtainAuthTokenResponse> {
	return get<ObtainAuthTokenResponse>('/studio/refresh.json').pipe(map(toAuthTokenResponse));
}

/**
 * Gets new tokens and extends the limit the user is being warned about. An inactivity warning only refreshes the
 * activity time; the absolute session limit is restarted, and one extension used, only when that limit is the one
 * about to expire. Unlike the token refresh, this is a POST as it changes state, so it requires the XSRF token.
 **/
export function extendSession(xsrfToken: string): Observable<ObtainAuthTokenResponse> {
	return post<ObtainAuthTokenResponse>('/studio/refresh.json', null, { [XSRF_TOKEN_HEADER_NAME]: xsrfToken }).pipe(
		map(toAuthTokenResponse)
	);
}

function toAuthTokenResponse(response: AjaxResponse<ObtainAuthTokenResponse>): ObtainAuthTokenResponse {
	const auth = response?.response;
	return {
		token: auth.token,
		expiresAt: new Date(auth.expiresAt).getTime(),
		expiresIn: auth.expiresIn,
		sessionExpiresAt: auth.sessionExpiresAt ? new Date(auth.sessionExpiresAt).getTime() : null,
		sessionExpiresIn: auth.sessionExpiresIn,
		canExtendSession: auth.canExtendSession
	};
}

export type FetchAuthTypeResponse = 'db' | 'ldap' | 'auth_headers' | 'saml';

export function fetchAuthenticationType(): Observable<FetchAuthTypeResponse> {
	return get<{ authType: FetchAuthTypeResponse }>('/studio/authType.json').pipe(
		map((response) => (response?.response?.authType?.toLowerCase() ?? 'db') as FetchAuthTypeResponse)
	);
}
