#!/bin/sh
set -ef

# Read the same compiler define the app target uses, including the compact -D form.
enabled=no
previous=
for flag in ${TW_ASSISTANT_SWIFT_FLAGS:-}; do
    if [ "$flag" = -DTW_WEATHER_ASSISTANT ] ||
        { [ "$previous" = -D ] && [ "$flag" = TW_WEATHER_ASSISTANT ]; }; then
        enabled=yes
        break
    fi
    previous=$flag
done

source="$SRCROOT/Support/AssistantLocalizations"
bundle="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
for lang in en ja ko es pt de fr; do
    folder="$bundle/$lang.lproj"
    if [ "$enabled" = yes ]; then
        mkdir -p "$folder"
        for table in AppShortcuts Localizable; do
            /usr/bin/plutil -convert binary1 -o - "$source/$lang.lproj/$table.strings" > "$folder/$table.strings"
        done
    else
        rm -f "$folder/AppShortcuts.strings" "$folder/Localizable.strings"
        case "$lang" in
            es|pt|de|fr)
                # An incremental build can still contain the directories from the old flag.
                if [ -d "$folder" ]; then rmdir "$folder"; fi
                ;;
        esac
    fi
done
