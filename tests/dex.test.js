import test from 'node:test';
import assert from 'node:assert/strict';
import { dexToJavaFiles, descriptorToJava, parseDex } from '../src/main/dex.js';
import { buildDex } from './fixtures.js';

test('type descriptors become Java types', () => {
  assert.equal(descriptorToJava('Ljava/lang/String;'), 'java.lang.String');
  assert.equal(descriptorToJava('I'), 'int');
  assert.equal(descriptorToJava('V'), 'void');
  assert.equal(descriptorToJava('[[I'), 'int[][]');
  assert.equal(descriptorToJava('Lcom/example/Outer$Inner;'), 'com.example.Outer$Inner');
});

test('a DEX file is parsed into classes, fields, and method signatures', () => {
  const parsed = parseDex(buildDex());
  assert.equal(parsed.counts.classes, 1);
  assert.deepEqual(parsed.counts, { strings: 13, types: 6, protos: 3, fields: 2, methods: 4, classes: 1 });
  const [demo] = parsed.classes;
  assert.equal(demo.name, 'com.example.Demo');
  assert.equal(demo.super, 'java.lang.Object');
  assert.deepEqual(demo.interfaces, ['java.lang.Runnable']);
  assert.equal(demo.source, 'Demo.java');
  assert.deepEqual(demo.fields.map((field) => [field.name, field.type, field.flags, field.kind]), [
    ['count', 'int', 0x1a, 'static'],
    ['name', 'java.lang.String', 0x1, 'instance'],
  ]);
  assert.deepEqual(demo.methods.map((method) => [method.name, method.returnType, method.parameters, method.flags, method.kind]), [
    ['<init>', 'void', [], 0x10001, 'direct'],
    ['helper', 'java.lang.String', ['int'], 0x101, 'direct'],
    ['run', 'void', [], 0x1, 'virtual'],
    ['calc', 'int', ['int', 'int'], 0x9, 'virtual'],
  ]);
});

test('generated Java stubs keep real signatures and admit missing bodies', () => {
  const { files, truncated } = dexToJavaFiles(parseDex(buildDex()).classes);
  assert.equal(truncated, false);
  assert.equal(files.length, 1);
  assert.equal(files[0].path, 'sources/java/com/example/Demo.java');
  assert.equal(files[0].lang, 'java');
  const lines = files[0].code.split('\n');
  assert.ok(lines.includes('package com.example;'));
  assert.ok(lines.includes('public class Demo implements java.lang.Runnable {'));
  assert.ok(lines.includes('    private static final int count = 0;'));
  assert.ok(lines.includes('    public java.lang.String name;'));
  assert.ok(lines.includes('    public Demo() {'));
  assert.ok(lines.includes('    public native java.lang.String helper(int p0);'));
  assert.ok(lines.includes('    public void run() {'));
  assert.ok(lines.includes('    public static int calc(int p0, int p1) {'));
  assert.ok(lines.includes('        return 0;'));
  assert.ok(files[0].code.includes('方法体未还原'));
  assert.ok(!files[0].code.includes('return null;'));
});

test('keywords and unsafe names are escaped in generated stubs', () => {
  const { files } = dexToJavaFiles([{
    name: 'a.class',
    access: 0x1,
    super: 'java.lang.Object',
    interfaces: [],
    source: null,
    fields: [{ name: 'int', type: 'int', flags: 0x1, kind: 'instance' }],
    methods: [{ name: 'new', returnType: 'void', parameters: [], flags: 0x1, codeOffset: 1, kind: 'virtual' }],
  }]);
  assert.equal(files[0].path, 'sources/java/a/class_.java');
  assert.ok(files[0].code.includes('public class class_ {'));
  assert.ok(files[0].code.includes('public int int_;'));
  assert.ok(files[0].code.includes('public void new_() {'));
});

test('files that are not DEX and malformed DEX tables are rejected', () => {
  assert.equal(parseDex(Buffer.from('not a dex file')), null);
  assert.equal(parseDex(Buffer.alloc(0x70)), null);
  const image = buildDex();
  assert.throws(() => parseDex(image.subarray(0, 0x80)), (error) => error.code === 'DEX_INVALID');
  const huge = Buffer.from(image);
  huge.writeUInt32LE(0x7fffffff, 0x38);
  assert.throws(() => parseDex(huge), (error) => error.code === 'DEX_INVALID');
  const outside = Buffer.from(image);
  outside.writeUInt32LE(0x7fffffff, 0x3c);
  assert.throws(() => parseDex(outside), (error) => error.code === 'DEX_INVALID');
  const unterminated = Buffer.from(image);
  unterminated.fill(0x41, unterminated.length - 1);
  assert.throws(() => parseDex(unterminated), (error) => error.code === 'DEX_INVALID');
});
