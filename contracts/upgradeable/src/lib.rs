#![no_std]

//! Upgrade-in-place fixture v1. Admin-gated contract upgrade preserving state.

use soroban_sdk::{contract, contracterror, contractimpl, symbol_short, Address, BytesN, Env};

#[contracterror]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum UpgradeError {
    Unauthorized = 1,
    SameCode = 2,
}

#[contract]
pub struct UpgradeableV1;

fn admin(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&symbol_short!("admin"))
        .expect("admin not initialized")
}

#[contractimpl]
impl UpgradeableV1 {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&symbol_short!("admin"), &admin);
        env.storage().instance().set(&symbol_short!("value"), &0u32);
        env.storage().instance().set(&symbol_short!("version"), &1u32);
    }

    pub fn get(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&symbol_short!("value"))
            .unwrap_or(0)
    }

    pub fn version(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&symbol_short!("version"))
            .unwrap_or(1)
    }

    pub fn set(env: Env, value: u32) {
        admin(&env).require_auth();
        env.storage().instance().set(&symbol_short!("value"), &value);
    }

    pub fn upgrade(
        env: Env,
        new_wasm_hash: BytesN<32>,
        operator: Address,
    ) -> Result<(), UpgradeError> {
        operator.require_auth();
        if operator != admin(&env) {
            return Err(UpgradeError::Unauthorized);
        }
        env.deployer().update_current_contract_wasm(new_wasm_hash);
        Ok(())
    }

    pub fn migrate(env: Env, value: u32) {
        admin(&env).require_auth();
        env.storage().instance().set(&symbol_short!("value"), &value);
    }
}
