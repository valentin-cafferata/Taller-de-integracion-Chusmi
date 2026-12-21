<?php

/**
 * Configuración de EspoCRM versionada en el repo.
 *
 * Se monta en /var/www/html/data/config-override.php y se fusiona por encima
 * de data/config.php (ver Espo\Core\Utils\Config::load). Así la interfaz
 * simplificada sobrevive a un `git clone` + `docker compose up` sin depender
 * de cambios hechos a mano en la UI de administración.
 */
return [
    // Solo las entidades propias del taller en la barra de navegación.
    'tabList' => [
        'CContact',
        'CProduct',
    ],
    // Creación rápida y búsqueda global limitadas a esas entidades.
    'quickCreateList' => [
        'CContact',
        'CProduct',
    ],
    'globalSearchEntityList' => [
        'CContact',
        'CProduct',
    ],
    // Listas de actividades/notificaciones que apuntaban a entidades ocultas.
    'calendarEntityList' => [],
    'activitiesEntityList' => [],
    'historyEntityList' => [],
    'assignmentNotificationsEntityList' => [],
    'assignmentEmailNotificationsEntityList' => [],
    'streamEmailNotificationsEntityList' => [],
    'streamEmailNotificationsTypeList' => [],
    // Inicio sin dashlets de Stream/Actividades (apuntan a entidades ocultas).
    'forcedDashboardLayout' => [
        [
            'name' => 'Inicio',
            'layout' => [],
        ],
    ],
];
