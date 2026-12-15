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
 * Below MUI's `sm` breakpoint the global sidebar is a temporary drawer and the toolbar may wrap.
 * WCAG 2.1 SC 1.4.10's 320px width sits in this range. Desktop (`sm` and up) is unchanged.
 * Same string as the default theme's `breakpoints.down('sm')`.
 * Kept off the toolbar barrel (`export *`) so it does not become package API.
 */
export const GLOBAL_APP_REFLOW_QUERY = '@media (max-width:599.95px)';

/** The global sidebar paper. The toolbar toggle points at it with aria-controls. */
export const GLOBAL_APP_SIDEBAR_ID = 'globalAppSidebar';
