<?php

namespace Espo\Custom\Hooks\CContact;

use Espo\Core\Exceptions\BadRequest;
use Espo\Core\Exceptions\Conflict;
use Espo\Core\Hook\Hook\BeforeSave;
use Espo\ORM\Entity;
use Espo\ORM\EntityManager;
use Espo\ORM\Repository\Option\SaveOptions;

/**
 * Normaliza `phoneWA` y garantiza su unicidad entre contactos activos de CContact.
 */
class UniquePhoneWA implements BeforeSave
{
    public function __construct(
        private EntityManager $entityManager,
    ) {}

    /**
     * Normaliza `phoneWA` a solo dígitos y rechaza duplicados antes de persistir.
     *
     * @throws BadRequest Si `phoneWA` no contiene dígitos válidos o excede 32 caracteres.
     * @throws Conflict Si ya existe otro contacto activo con el mismo `phoneWA`.
     */
    public function beforeSave(Entity $entity, SaveOptions $options): void
    {
        $rawPhone = $entity->get('phoneWA');

        if ($rawPhone === null || $rawPhone === '') {
            return;
        }

        $normalizedPhone = preg_replace('/\D+/', '', (string) $rawPhone) ?? '';

        if ($normalizedPhone === '') {
            throw new BadRequest('El número de WhatsApp (phoneWA) debe contener al menos un dígito.');
        }

        if (strlen($normalizedPhone) > 32) {
            throw new BadRequest('El número de WhatsApp (phoneWA) no puede superar los 32 dígitos.');
        }

        $entity->set('phoneWA', $normalizedPhone);

        $where = ['phoneWA' => $normalizedPhone];

        if (!$entity->isNew() && $entity->getId()) {
            $where['id!='] = $entity->getId();
        }

        $existing = $this->entityManager
            ->getRDBRepository('CContact')
            ->where($where)
            ->select(['id'])
            ->findOne();

        if ($existing !== null) {
            throw new Conflict("Ya existe otro contacto con el número de WhatsApp '$normalizedPhone'.");
        }
    }
}
