<?php

namespace App\Http\Requests\PlayingTable;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Falla de mesa (TABLES-3): destino opcional para el grupo afectado y motivo.
 */
class ReportPlayingTableFailureRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'target_playing_table_id' => ['nullable', 'integer', 'exists:playing_tables,id'],
            'reason' => ['nullable', 'string', 'max:500'],
        ];
    }

    public function messages(): array
    {
        return [
            'target_playing_table_id.integer' => 'La mesa seleccionada no es válida.',
            'target_playing_table_id.exists' => 'La mesa seleccionada no existe.',
            'reason.string' => 'El motivo debe ser un texto.',
            'reason.max' => 'El motivo no puede superar los 500 caracteres.',
        ];
    }

    public function targetPlayingTableId(): ?int
    {
        $id = $this->validated('target_playing_table_id');

        return $id !== null ? (int) $id : null;
    }

    public function reason(): ?string
    {
        $reason = $this->validated('reason');

        return is_string($reason) && trim($reason) !== '' ? trim($reason) : null;
    }
}
