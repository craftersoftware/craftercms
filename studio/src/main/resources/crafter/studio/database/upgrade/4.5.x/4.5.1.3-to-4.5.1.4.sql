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

CREATE TABLE IF NOT EXISTS `password_reset_token`
(
    `token_hash` VARCHAR(64)  NOT NULL,
    `username`   VARCHAR(255) NOT NULL,
    `expires_at` TIMESTAMP    NOT NULL,
    PRIMARY KEY (`token_hash`),
    INDEX `password_reset_token_ix_username` (`username`),
    INDEX `password_reset_token_ix_expires_at` (`expires_at`)
)
    ENGINE = InnoDB
    ROW_FORMAT = DYNAMIC ;
