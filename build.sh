#!/bin/bash
set -e
V=$1; [ -z "$V" ] && { echo "Version fehlt"; exit 1; }
BT=/home/claude/sdk/android-16; JAR=/home/claude/sdk/android-37.0/android.jar
SRC=/home/claude/laserwerk/app/src/main; B=/home/claude/lwbuild
rm -rf $B; mkdir -p $B/res $B/gen $B/cls $B/dex
$BT/aapt2 compile --dir $SRC/res -o $B/res/
$BT/aapt2 link -o $B/base.apk -I $JAR --manifest $SRC/AndroidManifest.xml -A $SRC/assets --java $B/gen $B/res/*.flat --min-sdk-version 26 --target-sdk-version 37
javac -source 17 -target 17 -XDstringConcat=inline -nowarn -classpath $JAR -d $B/cls $(find $SRC/java $B/gen -name '*.java') 2>&1 | grep -v "^Note:" || true
[ -n "$(find $B/cls -name '*.class')" ] || { echo "javac fehlgeschlagen"; exit 1; }
$BT/d8 --release --min-api 26 --lib $JAR --output $B/dex $(find $B/cls -name '*.class')
cp $B/base.apk $B/un.apk; (cd $B/dex && zip -q ../un.apk classes.dex)
$BT/zipalign -f -p 4 $B/un.apk $B/al.apk
$BT/apksigner sign --ks /home/claude/keys/laserwerk.jks --ks-key-alias laserwerk --ks-pass pass:laserwerk --key-pass pass:laserwerk --out /home/claude/laserwerk-$V-release.apk $B/al.apk
$BT/apksigner verify /home/claude/laserwerk-$V-release.apk && ls -l /home/claude/laserwerk-$V-release.apk
