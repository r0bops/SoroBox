#![no_std]

//! Edge-case fixture for playground discovery tests.
//! It declares an unsupported constructor and a method with an unsupported
//! complex argument type so the UI can explain those limits without guessing.

use soroban_sdk::{contract, contractimpl, Bytes, Env};

#[contract]
pub struct PlaygroundEdge;

#[contractimpl]
impl PlaygroundEdge {
    pub fn __constructor(_env: Env, _seed: u64) {}

    pub fn echo(_env: Env, data: Bytes) -> Bytes {
        data
    }

    pub fn ping(_env: Env) -> u32 {
        1
    }
}
