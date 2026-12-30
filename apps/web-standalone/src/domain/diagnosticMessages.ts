import type { Diagnostic } from './types';

function translateRequiredVerb(verb: string): string {
  return verb === 'requires' ? 'требует' : 'рекомендует';
}

function translateScope(scope: string): string {
  return scope === 'nested type' ? 'вложенного типа' : 'типа';
}

/**
 * Translates validator diagnostic messages into Russian while preserving
 * the original error code (displayed separately in the UI).
 */
export function formatDiagnosticMessageRu(diag: Diagnostic): string {
  const msg = diag.message;

  switch (diag.code) {
    case 'INVALID_NODE':
      return 'Каждый элемент массива @graph должен быть JSON-объектом.';

    case 'MISSING_TYPE':
      return 'У блока отсутствует обязательное поле @type.';

    case 'UNKNOWN_TYPE': {
      const m = msg.match(/Unknown (nested )?schema\.org type '([^']+)'/);
      if (m) {
        return m[1]
          ? `Неизвестный вложенный тип Schema.org: «${m[2]}».`
          : `Неизвестный тип Schema.org: «${m[2]}».`;
      }
      return 'Указан неизвестный тип Schema.org.';
    }

    case 'DISALLOWED_PROPERTY': {
      const m = msg.match(/(Nested property|Property) '([^']+)' is not allowed for @type (.+)$/);
      if (m) {
        const prefix = m[1] === 'Nested property' ? 'Вложенное свойство' : 'Свойство';
        return `${prefix} «${m[2]}» не допускается для @type ${m[3]}.`;
      }
      return diag.field
        ? `Свойство «${diag.field}» не допускается для указанного типа Schema.org.`
        : 'Свойство не допускается для указанного типа Schema.org.';
    }

    case 'RR_MISSING_REQUIRED': {
      const mAny = msg.match(
        /^(Google Rich Results|Schema\.org) (requires|recommends) at least one of \[([^\]]+)\] for (nested type|type) '([^']+)'$/,
      );
      if (mAny) {
        const label = mAny[1] === 'Schema.org' ? 'Schema.org' : 'Google Rich Results';
        return `${label} ${translateRequiredVerb(mAny[2])} хотя бы одно из полей [${mAny[3]}] для ${translateScope(mAny[4])} «${mAny[5]}».`;
      }
      const mSpec = msg.match(
        /^(Google Rich Results|Schema\.org) (requires|recommends) 'price' \(or priceSpecification\.price\) for (nested type|type) '([^']+)'$/,
      );
      if (mSpec) {
        const label = mSpec[1] === 'Schema.org' ? 'Schema.org' : 'Google Rich Results';
        return `${label} ${translateRequiredVerb(mSpec[2])} поле «price» (или priceSpecification.price) для ${translateScope(mSpec[3])} «${mSpec[4]}».`;
      }
      const mReq = msg.match(
        /^(Google Rich Results|Schema\.org) (requires|recommends) '([^']+)' for (nested type|type) '([^']+)'$/,
      );
      if (mReq) {
        const label = mReq[1] === 'Schema.org' ? 'Schema.org' : 'Google Rich Results';
        return `${label} ${translateRequiredVerb(mReq[2])} поле «${mReq[3]}» для ${translateScope(mReq[4])} «${mReq[5]}».`;
      }
      return diag.field
        ? `Не заполнено обязательное поле «${diag.field}».`
        : 'Не заполнено обязательное поле.';
    }

    case 'RR_MISSING_RECOMMENDED': {
      const m = msg.match(
        /^(Google Rich Results|Schema\.org) recommends '([^']+)' for type '([^']+)'$/,
      );
      if (m) {
        const label = m[1] === 'Schema.org' ? 'Schema.org' : 'Google Rich Results';
        return `${label} рекомендует заполнить поле «${m[2]}» для типа «${m[3]}».`;
      }
      return diag.field
        ? `Рекомендуется заполнить поле «${diag.field}».`
        : 'Рекомендуется заполнить дополнительное поле.';
    }

    case 'DANGLING_ID_REF': {
      const m = msg.match(/Reference to @id '([^']+)'/);
      if (m) {
        return `Ссылка на @id «${m[1]}» не находит соответствующий блок в @graph.`;
      }
      return 'Ссылка @id указывает на несуществующий блок в @graph.';
    }

    case 'NODE_DROPPED_EMPTY': {
      const m = msg.match(/Block \((.+)\) has no populated fields/);
      if (m) {
        return `Блок (${m[1]}) не содержит заполненных полей и исключён из итоговой разметки.`;
      }
      return 'Пустой блок исключён из итоговой разметки.';
    }

    case 'REPEAT_INVALID_ITEM': {
      const m = msg.match(/Item at index (\d+) in '([^']+)'/);
      if (m) {
        return `Элемент #${Number(m[1]) + 1} из «${m[2]}» дал пустой или некорректный результат и был пропущен.`;
      }
      return 'Один из элементов массива $repeat дал пустой или некорректный результат.';
    }

    case 'PHONE_NO_COUNTRY_CODE': {
      const m = msg.match(/Telephone '([^']+)'/);
      if (m) {
        return `Телефон «${m[1]}» указан без кода страны («+»); значение оставлено без изменений.`;
      }
      return 'Телефон указан без кода страны («+»); значение оставлено без изменений.';
    }

    case 'INVALID_DATE_FORMAT': {
      const m = msg.match(/Invalid ISO 8601 date '([^']+)' for '([^']+)'/);
      if (m) {
        return `Некорректная дата ISO 8601 «${m[1]}» для поля «${m[2]}»; ожидается формат YYYY-MM-DD.`;
      }
      return 'Некорректный формат даты ISO 8601; ожидается YYYY-MM-DD.';
    }

    case 'SANITY_INVALID_RATING':
      return 'Поле ratingValue должно быть корректным конечным числом.';

    case 'SANITY_RATING_OUT_OF_RANGE': {
      const m = msg.match(/ratingValue ([^\s]+) is outside scale \[([^,]+), ([^\]]+)\]/);
      if (m) {
        return `Оценка ratingValue (${m[1]}) выходит за пределы шкалы [${m[2]}, ${m[3]}]; задайте bestRating/worstRating для нестандартной шкалы.`;
      }
      return 'Значение ratingValue выходит за пределы допустимой шкалы.';
    }

    case 'SANITY_AMBIGUOUS_PRICE': {
      if (diag.severity === 'warning') {
        const m = msg.match(/\((\S+) has 3 digits after dot\)/);
        if (m) {
          return `Неоднозначный формат цены (${m[1]} — 3 цифры после точки). Если это целая сумма в европейском формате, укажите 1299.00.`;
        }
        return 'Неоднозначный формат цены (3 цифры после точки).';
      }
      return 'Неоднозначный формат цены (одна запятая и 3 цифры после неё). Используйте точку для дробной части, например 1299.00.';
    }

    case 'SANITY_INVALID_PRICE': {
      const m = msg.match(/Price must be >= 0, got (.+)$/);
      if (m) {
        return `Цена должна быть ≥ 0, получено: ${m[1]}.`;
      }
      return 'Цена не является корректным числом.';
    }

    case 'SANITY_PRICE_ANOMALY': {
      const m = msg.match(/Price ([^\s]+) differs sharply from previous LKG price (.+)$/);
      if (m) {
        return `Цена ${m[1]} резко отличается от предыдущей LKG-цены ${m[2]}.`;
      }
      return 'Цена резко отличается от предыдущей сохранённой версии (LKG).';
    }

    case 'INVALID_CURRENCY': {
      const m = msg.match(/Invalid ISO 4217 currency code '([^']*)'/);
      if (m) {
        return `Некорректный код валюты ISO 4217 «${m[1]}». Укажите 3 заглавные латинские буквы (например, UAH, USD, EUR).`;
      }
      return 'Некорректный код валюты ISO 4217. Укажите 3 заглавные латинские буквы (например, UAH, USD, EUR).';
    }

    case 'INVALID_AVAILABILITY': {
      const m = msg.match(/Invalid availability '([^']*)'/);
      if (m) {
        return `Некорректный статус наличия «${m[1]}». Допустимы значения Schema.org ItemAvailability (например, InStock, OutOfStock, PreOrder или https://schema.org/InStock).`;
      }
      return 'Некорректный статус наличия. Укажите значение Schema.org ItemAvailability (например, InStock или https://schema.org/InStock).';
    }

    case 'INVALID_URL': {
      const m = msg.match(/Invalid URL '([^']*)' for '([^']+)'/);
      if (m) {
        return `Недопустимый URL «${m[1]}» в поле «${m[2]}». Разрешены только адреса http:// и https://.`;
      }
      return 'Недопустимый URL. Разрешены только адреса http:// и https://.';
    }

    case 'MISSING_NODE_ID': {
      const m = msg.match(/Block \((.+)\) has no @id/);
      if (m) {
        return `У блока (${m[1]}) отсутствует @id — на него нельзя сослаться из других блоков.`;
      }
      return 'У блока отсутствует @id — на него нельзя сослаться из других блоков.';
    }

    default:
      return msg;
  }
}
