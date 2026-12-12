package de.hitzler.laserwerk;

import android.service.notification.NotificationListenerService;

/* Nur damit Android uns die laufenden Mediensitzungen (Titel, Interpret) zeigt.
   Benachrichtigungen selbst werden nicht gelesen oder gespeichert. */
public class MusicListener extends NotificationListenerService {}
