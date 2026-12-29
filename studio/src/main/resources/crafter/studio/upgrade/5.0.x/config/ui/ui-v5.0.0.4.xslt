<?xml version="1.0" encoding="UTF-8"?>
<!--
  ~ Copyright (C) 2007-2026 Crafter Software Corporation. All Rights Reserved.
  ~
  ~ This program is free software: you can redistribute it and/or modify
  ~ it under the terms of the GNU General Public License version 3 as published by
  ~ the Free Software Foundation.
  ~
  ~ This program is distributed in the hope that it will be useful,
  ~ but WITHOUT ANY WARRANTY; without even the implied warranty of
  ~ MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
  ~ GNU General Public License for more details.
  ~
  ~ You should have received a copy of the GNU General Public License
  ~ along with this program.  If not, see <http://www.gnu.org/licenses/>.
  -->
<xsl:stylesheet version="2.0"
                xmlns:xsl="http://www.w3.org/1999/XSL/Transform">

    <!-- Identity template: copy everything by default -->
    <xsl:template match="@*|node()">
        <xsl:copy>
            <xsl:apply-templates select="@*|node()"/>
        </xsl:copy>
    </xsl:template>

    <!--
      Sites already at 5.0.0.3 may still have the deprecated TinyMCE autoresize_on_init option.
      Remove it from every tinymceOptions, whatever the JSON formatting: single line or multi-line, true or false, with a trailing comma, as the last key, or as the only key
    -->
    <xsl:template match="//widget[@id='craftercms.components.TinyMCE']//tinymceOptions/text()">
        <xsl:variable name="key" select="'&quot;autoresize_on_init&quot;\s*:\s*(true|false)'"/>
        <!-- Not the last key: drop the key, its trailing comma and the whitespace after it -->
        <xsl:variable name="step1" select="replace(., concat($key, '\s*,\s*'), '')"/>
        <!-- Last key: drop the comma before it and the key -->
        <xsl:variable name="step2" select="replace($step1, concat(',\s*', $key), '')"/>
        <!-- Only key -->
        <xsl:value-of select="replace($step2, $key, '')"/>
    </xsl:template>
</xsl:stylesheet>
