<?php

namespace App\Http\Requests\Group;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Traslado de un grupo a otra mesa (TABLES-3).
 */
class MoveGroupPlayingTableRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'playing_table_id' => ['required', 'integer', 'exists:playing_tables,id'],
        ];
    }

    public function messages(): array
    {
        return [
            'playing_table_id.required' => 'Seleccioná una mesa.',
            'playing_table_id.integer' => 'La mesa seleccionada no es válida.',
            'playing_table_id.exists' => 'La mesa seleccionada no existe.',
        ];
    }
}
