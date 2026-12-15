import { useState } from 'react';
import { Button, Card, CardContent, Input, Textarea, toast } from '@testhub/ui';
import { generateValue, simpleFaker, type JsonSchema } from '@testhub/shared-types';
import { PageHeader } from '@/components/common';

export default function TestData() {
  const [schema, setSchema] = useState(
    '{"type":"object","properties":{"email":{"type":"string","format":"email"},"quantity":{"type":"integer","minimum":1,"maximum":10}}}',
  );
  const [count, setCount] = useState(5);
  const [seed, setSeed] = useState(1);
  const [generated, setGenerated] = useState('');
  const [error, setError] = useState('');
  const generate = () => {
    try {
      const value = JSON.parse(schema) as JsonSchema;
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('Enter a JSON Schema object');
      if (!Number.isInteger(count) || count < 1 || count > 500)
        throw new Error('Choose between 1 and 500 rows');
      const faker = simpleFaker(seed);
      setGenerated(
        JSON.stringify(
          Array.from({ length: count }, () => generateValue(value, '', { faker })),
          null,
          2,
        ),
      );
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid schema');
    }
  };
  return (
    <>
      <PageHeader title="Test Data" />
      <div className="grid gap-4 p-6 lg:grid-cols-2">
        <Card>
          <CardContent className="space-y-4">
            <label className="grid gap-1 text-sm">
              JSON Schema
              <Textarea
                className="font-mono"
                rows={16}
                value={schema}
                onChange={(e) => setSchema(e.target.value)}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1 text-sm">
                Rows
                <Input
                  type="number"
                  min={1}
                  max={500}
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value))}
                />
              </label>
              <label className="grid gap-1 text-sm">
                Seed
                <Input type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value))} />
              </label>
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button onClick={generate}>Generate data</Button>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-4">
            <label className="grid gap-1 text-sm">
              Generated JSON
              <Textarea className="font-mono" rows={16} value={generated} readOnly />
            </label>
            <Button
              variant="outline"
              disabled={!generated}
              onClick={() =>
                void navigator.clipboard.writeText(generated).then(
                  () => toast.success('Copied'),
                  () => toast.error('Could not copy'),
                )
              }
            >
              Copy JSON
            </Button>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
